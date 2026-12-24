// Enscribe shorthand grammar
//
// Input: the full raw source of one enscribe construct, e.g. `<cite jones2001>`
// or `<# Introduction #>`. Produced by the micromark boundary finder.
//
// Output: an enscribeTag node object (type, tagname, positional, booleans,
// kwargs, id, classes, content, isOpaqueContent).
//
// This grammar handles all attribute forms and both sigil and named tags.
// Long-form DSL tags (<csv>...</csv>) are added in Slice 4.
//
// Slice 3: all attribute parsing is handled by Peggy rules (Attributes,
// Attribute, Id, Class, BoolTrue, BoolFalse, Keyword, BracketedList,
// Positional). The JS parseAttributes() helper has been removed.
//
// Slice 3.5: dollar ($, $$) and backtick (`, ```) sigil families added.
// ContentChar updated to include $ and ` so that nested sigil tags inside
// named-tag content are depth-tracked correctly (rule B).
//
// Multi-line: ContentItem and ContentChar allow \n (prose content spans lines).
// SigilBody* rules use ("\n" / "\r" / .) to match newlines in opaque content.
// Note: [\s\S] in Peggy compiles to /^[sS]/ (literal s/S only), not any-char.
// Line endings between list items are whitespace (_); an unquoted item holds none at its edges.
// _ takes \r as well as \n, and an identifier ends at either, so a Windows line ending is read as a Unix one.
//
// Escape rules: ContentItem replaces $ContentChar* for named-tag content, and a hash sigil's body
// is read by ContentItem too, up to the sign's closer (HashSigilBodyItem1/2/3; #796).
// Dollar and backtick sigil bodies remain opaque (no escape processing).
// Inline math/code spans inside named-tag content are also opaque: ContentItem
// recognises $…$, $$…$$, `…`, ``…`` via OpaqueSpan and returns them verbatim,
// so LaTeX commands and Windows paths survive escape processing (see OpaqueSpan
// below).
// Escape rules per notes/specs/escape-rules-spec.md (#482, Q4: an escape is read once):
//   - \X for ASCII punctuation (incl. \< \> \| \\ \^ \_ \{ \}) → one unit, kept as written; the
//     prose parse of the content reads it
//   - \X otherwise → enscribeParseError node

{{
  // ─── Global initializer — runs once when the module is loaded ───────────

  // The tags that keep their words as written (#812), by the registry's statement of what a tag's words are, and the
  // count of backticks before a `<`: NestedLongForm reads such a tag's long form whole in a tag's words, where its `<`
  // stands in no backticks. The tag finder asks the same two (src/parser/syntax.js, longFormInWords).
  import { keepsWordsAsWritten } from '../../core/dsl-registry.js'
  import { standsInBackticks } from '../in-backticks.js'

  function makeNode(tagname, extra) {
    return {
      type: 'enscribeTag',
      form: 'short',
      tagname,
      positional: [],
      booleans: {},
      kwargs: {},
      id: null,
      classes: [],
      atRefs: [],
      content: null,
      isOpaqueContent: false,
      selfClosing: false,
      ...extra,
    }
  }

  function emptyAttrs() {
    return { positional: [], booleans: {}, kwargs: {}, id: null, classes: [], atRefs: [], rawArgs: '' }
  }

  // #256: the default-attribute block for the shortcut rules, matching
  // from-markdown.js's defaultEnscribeTagAttrs() field-for-field (the two surfaces
  // must emit the same node shape). A fresh object per call (mutable [] / {} unaliased).
  function defaultAttrs() {
    return { positional: [], booleans: {}, kwargs: {}, id: null, classes: [], atRefs: [], rawArgs: '', selfClosing: false }
  }

  // A `^{…}` / `_{…}` shortcut: the node, or its error. One shape for the named-tag rules and a heading
  // sign's (SuperscriptShortcut, SubscriptShortcut, HashShortcut1/2/3; #796). `loc` is where the rule read it
  // (Peggy's location()): the node stands there, and its words begin after the mark and the brace.
  function shortcutNode(mark, content, loc) {
    const at = { line: loc.start.line, column: loc.start.column + 2, offset: loc.start.offset + 2 }
    return placed({
      type: 'enscribeTag', form: 'shortcut', tagname: mark === '^' ? 'sup' : 'sub',
      contentHandler: 'default',
      content: processContentItems(content, at),
      contentPlaces: [{ at: 0, ...at }],
      constructs: [part('sign', loc.start, along(loc.start, 2)), part('words', along(loc.start, 2), along(loc.end, -1)), part('sign', along(loc.end, -1), loc.end)],
      isOpaqueContent: false,
      ...defaultAttrs(),
    }, loc)
  }
  function shortcutError(subtype, source, loc) {
    const error = placed({ type: 'enscribeParseError', subtype, source }, loc)
    // A shortcut with no closing brace is like a tag with no closer: its opening is the error, and what follows it is
    // words (#815; source-constructs.md).
    if (subtype === 'unterminated-shortcut') error.constructs = [part('error', loc.start, along(loc.start, 2))]
    return error
  }

  // ─── A tag's parts (#815; source-constructs.md) ───────────────────────────
  // The grammar records each part of a tag as it reads it: its brackets, its name or sign, each argument, its bar and
  // its closer, each a span of the source the grammar reads (from location()). from-markdown.js places them in the
  // file with the tag's record of where its text stands. A positional word's kind (a format word, an address, a word a
  // tag lists as a flag) is the vocabulary's to say: the grammar records it as `positional`, with its number.

  /** A part of the kind `kind`, from `start` to `end`. */
  function part(kind, start, end, extra) {
    return { kind, start: point(start), end: point(end), ...extra }
  }
  /** The point `n` characters after `p`, on its line. */
  function along(p, n) {
    return { line: p.line, column: p.column + n, offset: p.offset + n }
  }
  /** What stands between a quoted value's quotes: its words. */
  function between(loc) {
    return { start: along(loc.start, 1), end: along(loc.end, -1) }
  }
  /**
   * The parts of a tag's arguments. A setting gives three: its name; its `=` and value, which carries the setting's
   * name and where each character of the value was read (`chars`, for its record; from-markdown.js takes it off once
   * it has made the record); and the value's words between its quotes (`setting-words`), which the walk of the
   * source's parts draws as a tag's words where the setting is content. Each escape in a quoted value is a part too.
   */
  function argumentConstructs(attrList) {
    const parts = []
    let n = 0
    for (const a of attrList) {
      const { start, end } = a.loc
      if (a.t === 'id') parts.push(part('id', start, end))
      else if (a.t === 'class') parts.push(part('class', start, end))
      else if (a.t === 'bool') parts.push(part('flag', start, end))
      else if (a.t === 'atref') parts.push(part('reference-key', start, end))
      else if (a.t === 'pos') parts.push(part('positional', start, end, { n: n++ }))
      else if (a.t === 'kwarg') {
        parts.push(part('setting-name', start, along(start, a.k.length)))
        parts.push(part('setting-value', along(start, a.k.length), end, { name: a.k, chars: a.at }))
        parts.push(part('setting-words', a.inside.start, a.inside.end, { name: a.k }))
        // Each escape in a quoted value: Enscribe reads its backslash as an escape (reply 35).
        for (const e of a.escapes) parts.push(part('escape', e.start, e.end))
      }
    }
    return parts
  }
  /**
   * The parts of a tag the grammar read at `loc`: its opening (`open` characters: a `<` and a name, or a sign), its
   * arguments, its bar (the character before `at`, where its words begin), and its closer (`close` characters at its
   * end). `name` is a named tag's name, which follows its `<`.
   */
  function tagConstructs(loc, { name, sign, attrs, at, close }) {
    const parts = []
    if (name !== undefined) {
      parts.push(part('bracket', loc.start, along(loc.start, 1)))
      parts.push(part('tag-name', along(loc.start, 1), along(loc.start, 1 + name.length)))
    } else {
      parts.push(part('sign', loc.start, along(loc.start, sign.length)))
    }
    if (attrs?.constructs) parts.push(...attrs.constructs)
    if (at) parts.push(part('bar', along(at, -1), at))
    parts.push(part(name !== undefined ? 'bracket' : 'sign', along(loc.end, -close.length), loc.end))
    return parts
  }

  // ─── Where a piece built out of a tag's words stands (#524) ───────────────
  // recursive-content-spec.md, "Where a node stands": a piece the grammar builds out of a tag's words (a
  // `^{…}` / `_{…}`, an escape error) stands where the rule read it, and the tag's rule counts that place in
  // the tag's words (processContentItems): line 1, column 1, offset 0 is their first character. The reading
  // of the words moves it into the file with the rest (core/content-places.js).

  /** The piece, standing where `loc` (Peggy's location()) says the rule read it. */
  function placed(node, loc) {
    node.position = { start: point(loc.start), end: point(loc.end) }
    return node
  }
  function point(p) {
    return { line: p.line, column: p.column, offset: p.offset }
  }
  /** A point of the source the grammar reads, counted in words that begin at the point `at`. */
  function inWords(p, at) {
    return {
      line: p.line - at.line + 1,
      column: p.line === at.line ? p.column - at.column + 1 : p.column,
      offset: p.offset - at.offset,
    }
  }
  /** A piece of words that begin at `at`: its place, and where its own words stand, counted in those words. */
  function intoWords(piece, at) {
    if (piece.position) piece.position = { start: inWords(piece.position.start, at), end: inWords(piece.position.end, at) }
    if (piece.contentPlaces) piece.contentPlaces = piece.contentPlaces.map((e) => ({ at: e.at, ...inWords(e, at) }))
    if (piece.constructs) piece.constructs = piece.constructs.map((c) => ({ ...c, start: inWords(c.start, at), end: inWords(c.end, at) }))
    return piece
  }

  function applyAttributes(attrList) {
    const result = emptyAttrs()
    result.constructs = argumentConstructs(attrList)
    for (const attr of attrList) {
      if (attr.t === 'id')    result.id = attr.v
      if (attr.t === 'class') result.classes.push(attr.v)
      if (attr.t === 'bool')  result.booleans[attr.k] = attr.v
      if (attr.t === 'kwarg') result.kwargs[attr.k] = attr.v
      if (attr.t === 'pos')   result.positional.push(attr.v)
      if (attr.t === 'atref') result.atRefs.push(attr.v)
    }
    return result
  }

  // Collapse an array of content items (strings | enscribeParseError objects)
  // into the canonical content value:
  //   - No errors → join all strings into one string (backward-compatible)
  //   - Has errors → array with consecutive strings merged, errors in position
  function processContentItems(items, at) {
    const hasErrors = items.some(item => typeof item !== 'string')
    if (!hasErrors) return items.join('')
    const result = []
    let text = ''
    for (const item of items) {
      if (typeof item === 'string') {
        text += item
      } else {
        if (text) { result.push(text); text = '' }
        // The piece stands in the words, which begin at `at` (#524).
        result.push(intoWords(item, at))
      }
    }
    if (text) result.push(text)
    return result
  }
}}

// ─── Top-level rule ────────────────────────────────────────────────────────

EnscribeConstruct
  = SigilTag3 / SigilTag2 / SigilTag1
  / SigilTagDollar2 / SigilTagDollar1
  / SigilTagBt3 / SigilTagBt1
  / SelfClosingNamedTag / NamedTag

// ─── Sigil tags ────────────────────────────────────────────────────────────
//
// Each sigil level is a separate rule (longest first, so ### is tried before
// ## and ## before #). Two alternatives per level:
//   1. With `|` — Attributes rule parses attrs, then content follows
//   2. Without `|` — entire body is prose content, no attribute parsing
//
// Hash sigil bodies are prose, read by the named-tag content rule: HashSigilBodyItem1/2/3.
// Dollar and backtick sigil bodies are opaque (no escape processing).

// Hash sigils carry heading prose — recursively parsed, not opaque
// (contentHandler: 'default', isOpaqueContent: false). makeNode's default
// for isOpaqueContent is false; the rules below let that default stand
// rather than overriding it to true.

SigilTag3
  = "<" "###" attrs:Attributes "|" at:Here content:HashSigilBodyItem3* "###>" {
      const node = makeNode("###")
      Object.assign(node, attrs)
      node.content = processContentItems(content, at)
      node.contentAt = at
      node.constructs = tagConstructs(location(), { sign: "<###", attrs, at, close: "###>" })
      return node
    }
  / "<" "###" at:Here content:HashSigilBodyItem3* "###>" {
      return makeNode("###", { content: processContentItems(content, at), contentAt: at, constructs: tagConstructs(location(), { sign: "<###", close: "###>" }) })
    }

SigilTag2
  = "<" "##" attrs:Attributes "|" at:Here content:HashSigilBodyItem2* "##>" {
      const node = makeNode("##")
      Object.assign(node, attrs)
      node.content = processContentItems(content, at)
      node.contentAt = at
      node.constructs = tagConstructs(location(), { sign: "<##", attrs, at, close: "##>" })
      return node
    }
  / "<" "##" at:Here content:HashSigilBodyItem2* "##>" {
      return makeNode("##", { content: processContentItems(content, at), contentAt: at, constructs: tagConstructs(location(), { sign: "<##", close: "##>" }) })
    }

SigilTag1
  = "<" "#" attrs:Attributes "|" at:Here content:HashSigilBodyItem1* "#>" {
      const node = makeNode("#")
      Object.assign(node, attrs)
      node.content = processContentItems(content, at)
      node.contentAt = at
      node.constructs = tagConstructs(location(), { sign: "<#", attrs, at, close: "#>" })
      return node
    }
  / "<" "#" at:Here content:HashSigilBodyItem1* "#>" {
      return makeNode("#", { content: processContentItems(content, at), contentAt: at, constructs: tagConstructs(location(), { sign: "<#", close: "#>" }) })
    }

// ─── Hash sigil body items: the named-tag content rule, up to the sign's closer ─────────
//
// A heading sign's body is read by the rule a named tag's content is read by (shorthand-syntax.md,
// "Closing rules — Short form"; #796): `ContentItem`, so an escape is one unit, a span or a nested math
// or code sign is read whole (backslashes kept), and any other `<` + letter opens a nested construct. The
// sign's own closer takes the place of the `>`: the outer !("#>") stops the * loop there, and a `>` that
// closes nothing is a character of the title (`<# Why a > b #>`), in a `^{…}` / `_{…}` too (HashShortcut1/2/3,
// tried before ContentItem's own shortcuts, whose braces end at a `>`). The tag finder reads the same body by
// the same rule (src/parser/syntax.js, `tagContent` with the sign's closer), so the two end it at the
// same place. Until #796 these rules read the body character by character (HashSigilBodyChar1/2/3), so a
// backslash in a title's mathematics or code was read as an escape.

HashSigilBodyItem1
  = !("#>") item:(HashShortcut1 / ContentItem / ">")  { return item }

HashSigilBodyItem2
  = !("##>") item:(HashShortcut2 / ContentItem / ">")  { return item }

HashSigilBodyItem3
  = !("###>") item:(HashShortcut3 / ContentItem / ">")  { return item }

// ─── Dollar sigil tags ─────────────────────────────────────────────────────
// Opaque content — no escape processing.

SigilTagDollar2
  = "<" "$$" attrs:Attributes "|" at:Here content:$SigilBodyDollar2 "$$>" {
      const node = makeNode("$$", { isOpaqueContent: true })
      Object.assign(node, attrs)
      node.content = content
      node.contentAt = at
      node.constructs = tagConstructs(location(), { sign: "<$$", attrs, at, close: "$$>" })
      return node
    }
  / "<" "$$" at:Here content:$SigilBodyDollar2 "$$>" {
      return makeNode("$$", { isOpaqueContent: true, content, contentAt: at, constructs: tagConstructs(location(), { sign: "<$$", close: "$$>" }) })
    }

SigilTagDollar1
  = "<" "$" attrs:Attributes "|" at:Here content:$SigilBodyDollar1 "$>" {
      const node = makeNode("$", { isOpaqueContent: true })
      Object.assign(node, attrs)
      node.content = content
      node.contentAt = at
      node.constructs = tagConstructs(location(), { sign: "<$", attrs, at, close: "$>" })
      return node
    }
  / "<" "$" at:Here content:$SigilBodyDollar1 "$>" {
      return makeNode("$", { isOpaqueContent: true, content, contentAt: at, constructs: tagConstructs(location(), { sign: "<$", close: "$>" }) })
    }

// . matches any char except newlines; "\n"/"\r" covers line endings.
SigilBodyDollar2 = (!("$$>") ("\n" / "\r" / .))*
SigilBodyDollar1 = (!("$>") ("\n" / "\r" / .))*

// ─── Backtick sigil tags ────────────────────────────────────────────────────
// Opaque content — no escape processing.

SigilTagBt3
  = "<" "```" attrs:Attributes "|" at:Here content:$SigilBodyBt3 "```>" {
      const node = makeNode("```", { isOpaqueContent: true })
      Object.assign(node, attrs)
      node.content = content
      node.contentAt = at
      node.constructs = tagConstructs(location(), { sign: "<```", attrs, at, close: "```>" })
      return node
    }
  / "<" "```" at:Here content:$SigilBodyBt3 "```>" {
      return makeNode("```", { isOpaqueContent: true, content, contentAt: at, constructs: tagConstructs(location(), { sign: "<```", close: "```>" }) })
    }

SigilTagBt1
  = "<" "`" attrs:Attributes "|" at:Here content:$SigilBodyBt1 "`>" {
      const node = makeNode("`", { isOpaqueContent: true })
      Object.assign(node, attrs)
      node.content = content
      node.contentAt = at
      node.constructs = tagConstructs(location(), { sign: "<`", attrs, at, close: "`>" })
      return node
    }
  / "<" "`" at:Here content:$SigilBodyBt1 "`>" {
      return makeNode("`", { isOpaqueContent: true, content, contentAt: at, constructs: tagConstructs(location(), { sign: "<`", close: "`>" }) })
    }

SigilBodyBt3 = (!("```>") ("\n" / "\r" / .))*
SigilBodyBt1 = (!"`>" ("\n" / "\r" / .))*

// ─── Named tags ────────────────────────────────────────────────────────────
//
// Short form only (long-form DSL tags added in Slice 4).
// Two variants: with content (after `|`) and without.
// Rule B depth tracking is implemented via recursive ContentChar (for the
// nested-construct alternative in ContentItem).

SelfClosingNamedTag
  // Spaces or tabs may stand between the `/` and the `>`, as the finder reads the slash form (#482).
  = "<" name:TagName attrs:Attributes "/" gap:$[ \t]* ">" {
      const node = makeNode(name, { selfClosing: true })
      Object.assign(node, attrs)
      node.constructs = tagConstructs(location(), { name, attrs, close: `/${gap}>` })
      return node
    }

NamedTag
  = "<" name:TagName attrs:Attributes "|" at:Here content:PipeContent ">" {
      const node = makeNode(name, { isOpaqueContent: true })
      Object.assign(node, attrs)
      node.content = processContentItems(content.items, at)
      node.typedContent = content.typed
      node.contentAt = at
      node.constructs = tagConstructs(location(), { name, attrs, at, close: ">" })
      return node
    }
  / "<" name:TagName attrs:Attributes ">" {
      const node = makeNode(name)
      Object.assign(node, attrs)
      node.constructs = tagConstructs(location(), { name, attrs, close: ">" })
      return node
    }

// `:` is intentionally NOT in this char class. It is reserved for the future
// `host:language` scoping form (`<diagram:mermaid>`) — the reserved
// disambiguator of last resort (format-words.md §"Authored forms"). Reserving
// it is a spec decision only; do not add `:` here until that form is built.
TagName = $([a-zA-Z][a-zA-Z0-9_-]*)

// Where a tag's words begin (#524): the point the grammar has reached, given to from-markdown.js as the tag's
// `contentAt` (it makes the tag's record of where its words stand from it, and takes the field off).
Here = "" { return location().start }

// ─── Content items: a tag's pipe content ───────────────────────────────────
//
// The content rule is the one the tag finder reads (src/parser/syntax.js, `tagContent`;
// shorthand-syntax.md, "Closing rules — Short form"), so the two agree on where a tag ends (#482):
//   - `\X` is one unit: X never opens, closes or balances anything;
//   - an opaque span (OpaqueSpan) is read whole, never across a `>`;
//   - a nested math or code sigil (NestedSigil) is read to its mirrored closer, its content opaque;
//   - the long form of a tag that keeps its words as written (NestedLongForm) is read to the first closer of its name
//     on its line, its content opaque (#812); not where its `<` stands in backticks (in-backticks.js);
//   - any other `<` + letter / # / $ / ` / ^ / / opens a nested construct, which a `>` closes.
//
// An escape is read ONCE (#482, Q4; #553). In prose content the parse that reads the content as
// prose (the recursive-content pass: remark + Enscribe's extension) reads it, so the grammar keeps
// `\X` as written; it flags an X that is not ASCII punctuation. The content is handed over as typed
// too (`typedContent`): that is what a tag whose content is not prose keeps (`<code | …>`,
// `<table md | …>`; from-markdown.js), where a `\` is a `\` (#482, Q6).

PipeContent = items:ContentItem* { return { items, typed: text() } }

ContentItem
  = "\\" c:[!-/:-@\[-`{-~]              { return "\\" + c }
  / "\\" c:[^\n]                       { return placed({ type: 'enscribeParseError', subtype: 'unknown-escape-sequence', source: "\\" + c }, location()) }
  / "\\"                               { return placed({ type: 'enscribeParseError', subtype: 'unknown-escape-sequence', source: "\\" }, location()) }
  / SuperscriptShortcut
  / SubscriptShortcut
  / NestedSigil
  / NestedLongForm
  / $("<" [a-zA-Z#$`/^] ContentChar* ">")
  / OpaqueSpan
  / $[^>\\]

// ContentChar: the raw text of a nested construct, read by the same rule (no escape is
// processed here: the nested construct's own content is read when it is parsed in turn).

ContentChar
  = $("\\" AnyChar)
  / NestedSigil
  / NestedLongForm
  / "<" [a-zA-Z#$`/^] ContentChar* ">"
  / OpaqueSpan
  / [^>]

// The long form of a tag that keeps its words as written, read to the first closer of its name as one unit, its content
// opaque, as a nested sign is (#812; shorthand-syntax.md, "Closing rules — Short form"): `<code>a > b</code>`. The tags
// are those `keepsWordsAsWritten` names; not where the `<` stands in backticks, which `standsInBackticks` counts over
// the tag's text before the `<` (the input is the tag's own source, from its `<`), as the finder counts it. The opener
// is read as a long form's opener is (LongFormOpener); the closer is on the opener's line. The tag finder reads the
// same (src/parser/syntax.js, longFormInWords).
NestedLongForm
  = $(lt:("<" { return offset() }) name:TagName &{ return keepsWordsAsWritten(name) && !standsInBackticks(input.slice(0, lt)) }
      LongFormOpener ">"
      (!("</" end:TagName ">" &{ return end === name }) [^\n\r])*
      "</" close:TagName &{ return close === name } ">")

// A long form's settings, up to its `>`, as the finder reads them: a quoted value is one unit (in it, a backslash and
// the quote mark or a backslash after it are one unit), and so is `\\`; no `|`, escaped or not (in a table's cell the
// grammar is given `\|` as `|`), no line ending, and no `/` before the `>` with only spaces or tabs between (that is
// the self-closing form).
LongFormOpener
  = settings:$(LongFormOpenerUnit*) &{ return !/\/[ \t]*$/.test(settings) }

LongFormOpenerUnit
  = '"' ("\\" ["\\] / "\\" / [^"\\\n\r])* '"'
  / "'" ("\\" ['\\] / "\\" / [^'\\\n\r])* "'"
  / "\\" "\\"
  / "\\" !"|"
  / [^|>"'\\\n\r]

// A nested math or code sigil, read to its mirrored closer (its content is opaque).
NestedSigil
  = $("<$$" (!"$$>" AnyChar)* "$$>")
  / $("<$" (!"$>" AnyChar)* "$>")
  / $("<```" (!"```>" AnyChar)* "```>")
  / $("<`" (!"`>" AnyChar)* "`>")

AnyChar = "\n" / "\r" / .

// ─── Opaque inline spans: math and code spans in named-tag content ─────────
//
// Inline/display math ($…$, $$…$$) and code spans (`…`, ``…``) embed notation
// that carries its own backslash conventions: LaTeX commands (\in, \mathbb{R},
// \sqrt) and filesystem paths (C:\new\folder). Inside named-tag prose content
// these spans are OPAQUE — their interior is returned verbatim via text(), so
// the grammar's escape processing is skipped and backslash sequences survive.
// remark-math / CommonMark make the final rendering decision downstream on the
// intact string. This mirrors the always-opaque sigil forms (<$…$>, <`…`>) and
// the block form, and fulfils escape-rules-spec's promise (see "Unknown escape
// (in named-tag content)") that `C:\new\folder` inside a code span is opaque.
//
// Correctness invariant: OpaqueSpan returns the matched span EXACTLY. For a
// span containing no backslash, the emitted string is byte-identical to what
// the old per-character rules produced — existing output is unchanged. The only
// behavioural change is for spans that DO contain a backslash: those are now
// preserved verbatim instead of producing enscribeParseError nodes. The
// backslash escape alternatives sit FIRST in ContentItem, so an escaped
// delimiter (\$ or \`) is consumed as a markdown pass-through before any span
// can open — a literal dollar or backtick is still authorable.
//
// Longest delimiter first ($$ before $, `` before `). Content class [^>] allows
// { } (needed for \mathbb{Y}) and newlines, but stops at > so a span can never
// swallow the named-tag closer (consistent with ContentItem's $[^>\\] rule). A
// delimiter with no matching closer before > fails this rule and the opening
// character falls through to the regular-character rule (e.g. a lone currency $
// stays literal). NOT applied to BraceContentItem (^{…}/_{…}): its } closer is
// ambiguous with math braces (\mathbb{Y}); super/subscript math is a deliberate,
// documented exclusion. Hash sigil bodies read it too: they are read by ContentItem (#796).

OpaqueSpan
  = $("$$" (!"$$" [^>])* "$$")     // display math  $$…$$
  / $("$"  (!"$"  [^>])* "$")      // inline math   $…$
  / $("``" (!"``" [^>])* "``")     // code span     ``…``
  / $("`"  (!"`"  [^>])* "`")      // code span     `…`

// ─── Inline shortcut rules: ^{...} → <sup>, _{...} → <sub> ───────────────
//
// Braced form only. Bare ^ and _ (without following {) fall through to the
// regular-character rule in ContentItem and are treated as literal text.
//
// contentHandler: 'default' is set explicitly because makeNode() does not set
// it, and remarkRecursiveContent skips nodes where contentHandler !== 'default'.
//
// BraceContentItem stops at } (the brace closer) and > (the named-tag closer).
// Recursion inside BraceContentItem handles nested ^{}/_{} constructs.
//
// Error cases:
//   ^{} / _{} (empty braces)       → enscribeParseError (empty-shortcut)
//   ^{abc / _{abc (unterminated)   → enscribeParseError (unterminated-shortcut)

SuperscriptShortcut
  = "^" "{" content:BraceContentItem+ "}" { return shortcutNode('^', content, location()) }
  / "^" "{" "}" { return shortcutError('empty-shortcut', text(), location()) }
  / "^" "{" BraceContentItem* { return shortcutError('unterminated-shortcut', text(), location()) }

SubscriptShortcut
  = "_" "{" content:BraceContentItem+ "}" { return shortcutNode('_', content, location()) }
  / "_" "{" "}" { return shortcutError('empty-shortcut', text(), location()) }
  / "_" "{" BraceContentItem* { return shortcutError('unterminated-shortcut', text(), location()) }

// A `^{…}` / `_{…}` in a heading sign's title (#796): the shortcut rule with the sign's closer in place of the
// `>`, as the title's own items have it (HashSigilBodyItem1/2/3). Inside the braces a `>` is a character, and the
// sign's closer ends them: an open brace there is an unterminated shortcut, kept in the title, and the closer
// ends the title (the finder ends it there too: `tagContent` tries the closer at depth 0, braces open or not).
// A shortcut nested in the braces is read by the same rule. One rule per level: a Peggy rule takes no closer.

HashShortcut1
  = mark:[\^_] "{" content:HashBraceItem1+ "}" { return shortcutNode(mark, content, location()) }
  / [\^_] "{" "}" { return shortcutError('empty-shortcut', text(), location()) }
  / [\^_] "{" HashBraceItem1* { return shortcutError('unterminated-shortcut', text(), location()) }
HashBraceItem1 = !("#>") item:(HashShortcut1 / BraceContentItem / ">") { return item }

HashShortcut2
  = mark:[\^_] "{" content:HashBraceItem2+ "}" { return shortcutNode(mark, content, location()) }
  / [\^_] "{" "}" { return shortcutError('empty-shortcut', text(), location()) }
  / [\^_] "{" HashBraceItem2* { return shortcutError('unterminated-shortcut', text(), location()) }
HashBraceItem2 = !("##>") item:(HashShortcut2 / BraceContentItem / ">") { return item }

HashShortcut3
  = mark:[\^_] "{" content:HashBraceItem3+ "}" { return shortcutNode(mark, content, location()) }
  / [\^_] "{" "}" { return shortcutError('empty-shortcut', text(), location()) }
  / [\^_] "{" HashBraceItem3* { return shortcutError('unterminated-shortcut', text(), location()) }
HashBraceItem3 = !("###>") item:(HashShortcut3 / BraceContentItem / ">") { return item }

// BraceContentItem: content rule for the interior of ^{...} and _{...}.
//
// Mirrors ContentItem's escape structure but stops at } (brace closer) and
// > (named-tag closer) rather than at > alone. Recursive: calls
// SuperscriptShortcut / SubscriptShortcut for nested shortcuts.

BraceContentItem
  = "\\" c:[!-/:-@\[-`{-~]              { return "\\" + c }
  / "\\" c:[^\n}]                      { return placed({ type: 'enscribeParseError', subtype: 'unknown-escape-sequence', source: "\\" + c }, location()) }
  / "\\"                               { return placed({ type: 'enscribeParseError', subtype: 'unknown-escape-sequence', source: "\\" }, location()) }
  / SuperscriptShortcut
  / SubscriptShortcut
  / NestedSigil
  / NestedLongForm
  / $("<" [a-zA-Z#$`/^] ContentChar* ">")
  / $[^>}\\]

// ─── Attribute rules ────────────────────────────────────────────────────────
//
// Attributes returns an object with positional, booleans, kwargs, id, classes
// ready for Object.assign() into the node. The empty alternative (whitespace
// only, or no attrs at all) returns the same shape with default values.
//
// Attributes stops naturally at `|` or `>` because those characters are
// excluded from all identifier and tag-name character classes.

Attributes
  = _ head:Attribute tail:(_ ","? _ Attribute)* _ {
      // #409: alongside the parsed attrs, capture the region's raw text verbatim
      // (rawArgs). The generic parse treats commas as optional separators; a tag
      // with a scoped interior grammar (cite) re-reads rawArgs under its own rules
      // at the semantic layer. Capture-only — the parser stays meaning-free.
      const result = applyAttributes([head, ...tail.map(([, , , a]) => a)])
      result.rawArgs = text()
      return result
    }
  / _ { const result = emptyAttrs(); result.rawArgs = text(); return result }

Attribute
  = Id
  / Class
  / BoolTrue
  / BoolFalse
  / Keyword
  / BracketedList
  / AtRef
  / Positional

Id        = "#" v:Identifier      { return { t: 'id', v, loc: location() } }
AtRef     = "@" v:Identifier      { return { t: 'atref', v, loc: location() } }
Class     = "." v:TagName         { return { t: 'class', v, loc: location() } }
BoolTrue  = "+" k:TagName         { return { t: 'bool', k, v: true, loc: location() } }
BoolFalse = "-" k:TagName         { return { t: 'bool', k, v: false, loc: location() } }
Keyword   = k:TagName "=" v:Value { return { t: 'kwarg', k, v: v.text, at: v.at, inside: v.inside, escapes: v.escapes ?? [], loc: location() } }

BracketedList
  = "[" _ items:ListItems _ "]"   { return { t: 'pos', v: items, loc: location() } }

Positional
  = !("/" [ \t]* ">") v:Identifier { return { t: 'pos', v, loc: location() } }

ListItems
  = head:ListItem tail:(_ "," _ ListItem)* {
      return [head, ...tail.map(([, , , item]) => item)]
    }

// ListItem uses EscapedListItem instead of bare Identifier so that \, inside
// a bracketed list produces a literal comma rather than acting as a separator.
// Example: [smith2024\, jones2024] → one item "smith2024, jones2024".
// EscapedListItem is more permissive than Identifier (it takes spaces, line breaks and `< > | " '` inside an
// item; none at its edges) but is confined to the bracketed-list context.

ListItem = QuotedStringValue / EscapedListItem

// EscapedListItem: any chars except unescaped , ] and [, with no whitespace at its edges (shorthand-syntax.md,
// `list_item`; escape-rules-spec.md, "Bracketed list items"; #482): `[ a , b ]` is `a` and `b`, and a list laid out
// over lines is the same list. Whitespace inside an item is kept: a run of it is taken only when an item character
// follows, so the run before `,` or `]` is left to `_`. A line break inside an item is a line break in a value.
// \, → literal comma (prevents acting as list separator).

EscapedListItem
  = head:EscapedListItemChar tail:(s:$[ \t\r\n]* c:EscapedListItemChar { return s + c })* {
      return head + tail.join('')
    }

EscapedListItemChar
  = "\\" c:[,]          { return c }
  / [^,\[\] \t\r\n]    { return text() }

// A setting's value, with where the grammar read each of its characters (`at`, offsets in the text it reads), for the
// value's record (recursive-content-spec.md, "valuePlaces"), and where its words stand between its quotes (`inside`).
Value = QuotedValue / u:UnquotedValue { const loc = location(); return { text: u, at: Array.from(u, (_, i) => loc.start.offset + i), inside: { start: loc.start, end: loc.end } } }

// UnquotedValue is the unquoted value in keyword position (after `=`). It is
// identical to Identifier EXCEPT the first character may also be `#`, `.`, `-`,
// `+` or `@`, so `href=#section-2`, `href=.foo` and `href=-notes.pdf` parse as
// values without quoting — matching the quoted form (`href="#section-2"`). A value
// begins straight after the `=` (a lone `=` with spaces round it begins nothing),
// so a sign there can only begin the value. The relaxation is scoped to value
// position only: Identifier (unchanged) still governs ids, classes, atrefs, and
// positionals, so a bare `#id` / `.class` / `-flag` / `+flag` / `@ref` remains
// what it was and is never reinterpreted as a value (#291; #849).
UnquotedValue = $((IdentifierStart / [#.\-+@]) IdentifierCont*)

// ─── Shared terminals ──────────────────────────────────────────────────────

// A quoted value (escape-rules-spec.md, "Escapes in attributes"; #573): a backslash before the value's own quote
// mark, or before another backslash, stands for that character; every other backslash is kept as typed. It is read
// on one line. The tag scanner (src/parser/syntax.js, scanQuoted) reads the same units to find where a tag ends.
QuotedStringValue
  = '"' v:DoubleQuotedChar* '"' { return v.join('') }
  / "'" v:SingleQuotedChar* "'" { return v.join('') }

DoubleQuotedChar = "\\" c:["\\] { return c } / c:[^"\n] { return c }
SingleQuotedChar = "\\" c:['\\] { return c } / c:[^'\n] { return c }

// A setting's quoted value, read by the same characters as QuotedStringValue, with where each was read: the character
// an escape stands for stands where the file has it, after its backslash (escape-rules-spec.md, "Escapes in attributes").
QuotedValue
  = '"' v:DoubleQuotedUnit* '"' { return { text: v.map((u) => u.c).join(''), at: v.map((u) => u.at), inside: between(location()), escapes: v.filter((u) => u.escape).map((u) => u.escape) } }
  / "'" v:SingleQuotedUnit* "'" { return { text: v.map((u) => u.c).join(''), at: v.map((u) => u.at), inside: between(location()), escapes: v.filter((u) => u.escape).map((u) => u.escape) } }

// A unit of two characters is an escape: where it stands is kept, for its part (source-constructs.md).
DoubleQuotedUnit = c:DoubleQuotedChar { const loc = location(); return { c, at: loc.end.offset - 1, escape: loc.end.offset - loc.start.offset === 2 ? loc : null } }
SingleQuotedUnit = c:SingleQuotedChar { const loc = location(); return { c, at: loc.end.offset - 1, escape: loc.end.offset - loc.start.offset === 2 ? loc : null } }

// ─── Identifier ────────────────────────────────────────────────────────────
//
// Two-rule split mirrors the spec EBNF exactly.
// IdentifierStart excludes structural delimiters AND syntactic prefixes
//   (+, -, #, ., =, @) so those characters cannot begin an identifier. `@` is
//   the atref prefix (handled by the AtRef rule); excluding it here keeps a bare
//   `@key` an atref and stops `@` leaking into an id (`#@x`) or value (`k=@x`).
// IdentifierCont excludes structural delimiters but NOT `=`, which allows
//   URLs with query strings (e.g. "https://example.com?q=value") to appear
//   as bare positionals or keyword values without quoting. Keyword parsing is
//   unaffected: the Attribute rule tries Keyword (k:TagName "=" v:Value) before
//   Positional, and TagName uses its own strict char class that stops at `=`.

Identifier = $(IdentifierStart IdentifierCont*)

// An escaped pipe `\|` is one unit of the word, kept as written: it is never the separator
// (#482, U8). Without it, `\` is read as a word of its own and the `|` after it separates, so
// `<# A title with a \| in it #>` became the title "in it" and `<$ \|x\| $>` the math `x\| `.
// A sigil whose only pipes are escaped therefore has no arguments; its whole body is content.
// An escaped backslash `\\` is one unit too, so in `x\\|` the pipe is not escaped and separates.
IdentifierStart
  = "\\\\"
  / "\\|"
  / [^ \t\r\n<>|+\-#.="'\[\],@]

IdentifierCont
  = "\\\\"
  / "\\|"
  / [^ \t\r\n<>|"'\[\],]

// ─── Whitespace ────────────────────────────────────────────────────────────

_ = [ \t\n\r]*
