/**
 * Remark plugin for the enscribe shorthand syntax.
 *
 * Wires the micromark boundary finder (syntax.js) and the fromMarkdown
 * delegator (from-markdown.js) into the remark processor.
 *
 * Usage: through `enscribeParser()` below, which combines it after remark-math and GFM, the
 * order Enscribe reads in:
 *   unified().use(remarkParse).use(enscribeParser()).parse(source)
 * Alone (`enscribeParser({ markdown: false })`) it reads Enscribe's syntax without the Markdown
 * extensions, as the strict modes do. With the interpreter, it is not registered at all: the
 * interpreter registers it.
 *
 * Options: `{ sigils = true, inlineTags }`. Forwarded to `enscribeSyntax`. `inlineTags` is the
 * set of tags that sit in a line of text (#483): the interpreter hands it in through
 * `languageParser()` (interpreter/lib/content-model.js); without it, no tag does. With `sigils:
 * false` the SIGIL register is dropped from the finder (the `<# #>` / `<$ $>` /
 * `` <` `> `` sigil tags and the `<->` / `<*>` item markers pass through as
 * literal text; canonical named tags, `<li>`, long-form, and `^{}`/`_{}`
 * shortcuts are unaffected). This is how the #36 `canonical` strict-mode rung
 * builds its sigil-less re-parse. The default is the full finder, byte-identical.
 *
 * (`<tag>…</tag>` long-form parses for every named tag — the DSL/long-form parser
 * bug fix removed the registry gate. The historical `dslRegistry` option was
 * removed in that fix; no caller passed it.)
 *
 * @param {{ sigils?: boolean, inlineTags?: ReadonlySet<string> }} [options]
 */

import remarkMath from 'remark-math'
import { gfmAutolinkLiteral } from 'micromark-extension-gfm-autolink-literal'
import { gfmFootnote } from 'micromark-extension-gfm-footnote'
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough'
import { gfmTable } from 'micromark-extension-gfm-table'
import { gfmFromMarkdown, gfmToMarkdown } from 'mdast-util-gfm'
import { enscribeSyntax } from './syntax.js'
import { enscribeFromMarkdown } from './from-markdown.js'

/** No tag sits in a line of text: the parser's reading without the vocabulary (#483). */
const NO_TAGS = new Set()

/**
 * Markdown's link syntax, which Enscribe does not read in any register (shorthand-syntax.md, "Markdown
 * links and images are not read"): a bracket link or image (`[`, `![`, and the `](…)` or `][…]` that
 * closes one) and a definition line `[label]: url`. Switched off, their characters are ordinary text,
 * read as any text is, and a bracket never changes how the text around it is read: GFM's address
 * reading refuses an address after a `[` that may yet open a link's words, and with no link syntax
 * there is no such `[`. (GFM footnotes, `[^1]` and `[^1]: body`, are their own constructs and are read.)
 */
export const MARKDOWN_LINK_CONSTRUCTS = Object.freeze(['labelStartLink', 'labelStartImage', 'labelEnd', 'definition'])

/**
 * GFM (pipe tables, strikethrough, footnotes, addresses), registered as remark-gfm registers it,
 * from the same parts, with two changes. An address is read once, as the text is read
 * (notes/specs/idioms.md, "An address in text is a link"). And a task list's box is not read: GFM's
 * task-list part is left out, so `- [ ] alpha` is an item whose words are `[ ] alpha`, printed as
 * typed (ruled 2026-12-08, #481; notes/specs/lists.md).
 *
 * remark-gfm reads an address twice, as GitHub does: once as the text is read, where a backslash
 * escape is seen and stops it, and again in a pass over the text already read, after the escape is
 * gone. That second pass, the address extension's tree transform, is not registered here. Without
 * it `https\://x` is words, an importer's words written back as source read back as words, and
 * text the gate or an importer made is never made a link after it was read.
 *
 * @this {import('unified').Processor}
 * @returns {undefined}
 */
export function remarkGfmReadOnce() {
  const data = this.data()
  ;(data.micromarkExtensions ??= []).push(gfmAutolinkLiteral(), gfmFootnote(), gfmStrikethrough(), gfmTable())
  ;(data.fromMarkdownExtensions ??= []).push(gfmFromMarkdown().map(readOnce))
  ;(data.toMarkdownExtensions ??= []).push(gfmToMarkdown())
}

/** The address extension (the one that builds a link from GFM's `literalAutolink` token), without its pass over text already read. */
const readOnce = (extension) => (extension.enter?.literalAutolink ? { ...extension, transforms: [] } : extension)

/**
 * The parser's registers, in the one order every parser Enscribe assembles uses (#562).
 *
 * micromark tries the constructs of an extension combined later before those of one combined
 * earlier: `combineExtensions` puts each extension's constructs ahead of the ones already there,
 * unless a construct says `add: 'after'`. Enscribe's syntax is therefore combined last, after the
 * Markdown extensions (remark-math, GFM), so that wherever Enscribe and a Markdown
 * extension register a construct for the same character, Enscribe's is tried first. That is how
 * the tokenizer claims `<tag …>` constructs before any other parser sees them
 * (notes/specs/idioms.md; notes/specs/shorthand-syntax.md, "Parser architecture"), and how the
 * held paragraph reads a paragraph's first line before GFM's table does (held-paragraph.js).
 *
 * A unified preset, so the order is one list: `unified().use(remarkParse).use(enscribeParser())`.
 * The interpreter registers it on the outer processor; the inner, recovery, lift, table-cell and
 * strict-mode processors use it too (test/parser-assembly.test.js holds each of them to it).
 *
 * @param {{ markdown?: boolean, sigils?: boolean, inlineTags?: ReadonlySet<string> }} [options]
 *   markdown: the Markdown register's extensions (remark-math, GFM read once). The strict modes'
 *     processors leave them out (lib/strict-mode.js).
 *   sigils: forwarded to remarkEnscribe.
 *   inlineTags: the tags that sit in a line of text (#483), forwarded to remarkEnscribe. The
 *     interpreter passes the vocabulary's set through `languageParser()`; without it, none.
 * @returns {import('unified').Preset}
 */
export function enscribeParser({ markdown = true, sigils = true, inlineTags = NO_TAGS } = {}) {
  return {
    plugins: [
      ...(markdown ? [remarkMath, remarkGfmReadOnce] : []),
      [remarkEnscribe, { sigils, inlineTags }],
    ],
  }
}

/**
 * @this {import('unified').Processor}
 * @param {{ sigils?: boolean, inlineTags?: ReadonlySet<string> }} [options]
 * @returns {undefined}
 */
export default function remarkEnscribe(options = {}) {
  const data = this.data()

  if (!data.micromarkExtensions) data.micromarkExtensions = []
  if (!data.fromMarkdownExtensions) data.fromMarkdownExtensions = []

  data.micromarkExtensions.push(enscribeSyntax({ sigils: options.sigils !== false, inlineTags: options.inlineTags }))
  data.micromarkExtensions.push({ disable: { null: [...MARKDOWN_LINK_CONSTRUCTS] } })
  data.fromMarkdownExtensions.push(enscribeFromMarkdown())
}
