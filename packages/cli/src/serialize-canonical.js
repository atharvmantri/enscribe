// The Enscribe serializer: a lift tree (liftToCanonicalMdast) back to source, in one of
// three registers.
//
// Which command writes which register is the command line's own table (COMMAND_TARGETS,
// cli.js). The registers themselves are described at NEW_CALL, below.
//
// THE CONTRACT is the register round-trip law (notes/specs/lift-lower-round-trip.md):
// rendering the output gives the same eHTML as rendering the source; the output is a
// fixed point of itself; and re-parsing it adds no error node. The law is stated, and run
// over every document in the repository, by test/register-roundtrip.test.js.
//
// Where the law does not hold today is not hedged here. Every known break is an entry in
// test/register-roundtrip.known-failures.js, with its class, where that class's root
// lives and who owns the fix. Some classes have their root in this file and wait for
// their own work; each is noted at its place below (fence). The others are rooted in the
// parser, the gate or the language.
// Nothing in this file compensates for any of them.
//
// How a node is written is read from the node wherever the node says it:
//   - its attributes: one writer (attrs), bound by test to the tag-node factory;
//   - its sigil: the cipher map (TAGNAME_TO_SIGIL);
//   - raw-text content (a string): the sigil if the tag has one that holds it, else the long form;
//   - parsed content: pipe form or long form, from its children and from where the tag sits;
//   - a shorter form (a sigil, a markdown idiom): only when it reads back as the same node
//     (round-trip law 6), and only in a register the document's strict mode reads.
// Five things are still keyed on a tag's name, because the node does not say them:
//   - the section tags (SECTION_TAGS, the interpreter's own list): their content is a title;
//   - the apparatus containers (BLOCK_CONTAINER_TAGS): always the multi-line long form;
//   - `b`, `i`, `s`: the tags the gate reads the markdown emphasis idioms as. The gate
//     exports no table of that pairing, so EMPHASIS_IDIOMS repeats it by hand;
//   - `cite`: its arguments are their own language (ARGUMENT_INTERIORS);
//   - `a`: `lower` writes a link's address as its first word where it reads back so (linkAddressFirst).
//
// Not everything is written in named tags, even under 'canonical':
//   - math and code are written in their sigil, the shorter of two forms that read back alike,
//     where the sigil holds their content and the document reads sigils (#488);
//   - a thematic break (`---`), which the gate leaves in markdown shape, is written in markdown in
//     every target; a code block is written as its sign, or as a fence in the markdown target (#480).
// Lists are written as the canonical `<list>` / `<li>` construct (notes/specs/lists.md);
// the 'markdown' target uses the `- item` / `1. item` idiom where it can hold the list.
//
// WHAT IT HAS TO REPORT it hands to its caller as a fact, through an optional callback on
// its options (notes/specs/delivery-modes.md §Diagnostics, "Commands that write source"):
//   - onNoSourceForm(node): a marker was written where `node` stood (noSourceForm).
//   - onRegisterNotRead({ asked, written, strictMode }): the document's strict mode does not
//     read the target that was asked for, so a longer one is written (shortestRegisterRead).
// It builds no message and knows no file and no channel. The caller owns those: the
// importers' onDropped pattern, and the command line's one writer (writeSource, cli.js).

// Section tagnames derive from the interpreter's single source (#224), so the serializer
// can never disagree with the parser/interpreter on the section ladder.
import { SECTION_TAGNAMES } from '@enscribejs/enscribe/interpreter/lib/section-kinds';
// A tag's sigil comes from the cipher map (DESIGN.md §"Lift and lower": its tagname → sigil
// direction is this pass's). No sigil is spelled out by hand in this file.
import { TAGNAME_TO_SIGIL } from '@enscribejs/enscribe/core/tagname-sigil-map';
// The grammar's generated parser: asked which attribute values read back bare (grammarReads).
import { parse as parseTag } from '@enscribejs/enscribe/parser/generated/parser';
// The <cite> interior grammar's own writer (see ARGUMENT_INTERIORS).
import { citeArgsSource } from '@enscribejs/enscribe/interpreter/lib/cite-items';
// The document's strict mode: which registers it reads (shortestRegisterRead). The reader's
// pipeline: the Markdown writer is configured from it (writerExtensions). The tags that sit in
// a line of text, the set the parser is handed (sitsInALine, isPipeContent; #483).
import { detectStrictMode, buildEnscribePipeline, liftToCanonicalMdast, readLinkTarget, INLINE_TAGNAMES, tagsShownBare, contentAttributesOf, leadingChildOf } from '@enscribejs/enscribe';
import { opensWithTag } from '@enscribejs/enscribe/core/tag';
import { discover } from '@enscribejs/enscribe/core/walkers/discover';
// The Markdown half of writing text is the Markdown writer's own escape function (the engine
// of remark-stringify). See writeText.
import { toMarkdown } from 'mdast-util-to-markdown';
// Enscribe's half: the characters that start an Enscribe construct, from the parser's own
// construct table.
import { enscribeSyntax } from '@enscribejs/enscribe/parser/syntax';
// The reader's own character classifier, the one its emphasis runs are decided by (runForms).
import { classifyCharacter } from 'micromark-util-classify-character';

// Structural section tags: title lives in `content`; body is a sibling. Derived from
// the interpreter's SECTION_TAGNAMES.
const SECTION_TAGS = new Set(SECTION_TAGNAMES);

// Apparatus containers serialized as multi-line long form holding block children.
const BLOCK_CONTAINER_TAGS = new Set(['data', 'config', 'meta', 'bibliography']);

// THE STATE OF ONE CALL (synchronous; no concurrency). It is set when a call starts and put
// back when it ends — also when it throws (withCallState) — so each call has its own, and a
// listener may call back into this module without touching the write in flight.
const NEW_CALL = Object.freeze({
  // Output register:
  //   'canonical' — named tags (the default).
  //   'shorthand' — section sigils (`<# T #>`) where they exist; else canonical.
  //   'markdown'  — markdown heading / bold / italic / strike / list where they exist;
  //                 else shorthand/canonical (Enscribe-only elements stay).
  target: 'canonical',
  // The caller's listener for a node with no source form. Outside a call there is none.
  onNoSourceForm: undefined,
  // The target the command asked for: `lift` asks 'canonical'. What is written can be longer (`target`), where the
  // document's strict mode does not read the shorter register.
  asked: 'canonical',
  // Whether the document reads sigils: one whose strict mode is `canonical` does not.
  readsSigils: true,
  // Whether the document reads Markdown: one in a strict mode does not.
  readsMarkdown: true,
  // Whether what is written must stand in pipe content (aroundVerbatim).
  inPipe: false,
});
let CALL = NEW_CALL;

/** Run `write` with `changes` to the state of this call; the state comes back as it was afterwards. */
function withCallState(changes, write) {
  const before = CALL;
  CALL = { ...CALL, ...changes };
  try {
    return write();
  } finally {
    CALL = before;
  }
}

/**
 * Serialize a tree (Root) to Enscribe source.
 * @param {import('mdast').Root} tree
 * @param {{ target?: 'canonical'|'shorthand'|'markdown',
 *           onNoSourceForm?: (node: object) => void,
 *           onRegisterNotRead?: (swap: { asked: string, written: string, strictMode: string }) => void }} [opts]
 *   onNoSourceForm: called once for each node written as a marker, with the node.
 *   onRegisterNotRead: called once, when the target written is not the one asked for.
 */
export function serializeCanonical(tree, { target = 'canonical', onNoSourceForm, onRegisterNotRead } = {}) {
  const strictMode = detectStrictMode(tree);
  const written = shortestRegisterRead(target, strictMode);
  if (written !== target) onRegisterNotRead?.({ asked: target, written, strictMode });
  const readsSigils = SHORTEST_TARGET_READ[strictMode] !== 'canonical';
  const readsMarkdown = SHORTEST_TARGET_READ[strictMode] === 'markdown';
  return withCallState({ ...NEW_CALL, target: written, asked: target, onNoSourceForm, readsSigils, readsMarkdown }, () => {
    const body = serializeBlocks(tree.children ?? []);
    return body.replace(/\n+$/, '') + '\n';
  });
}

// The targets, from the canonical register down to the shortest — the one list of them
// (the tests take theirs from here) — and for each strict mode the shortest one a document
// in that mode still reads. A strict mode is named for the loosest register it interprets
// (strict-mode.md): `canonical` reads named tags only, `sigil` reads sigils too, `off`
// reads everything.
export const SERIALIZER_TARGETS = Object.freeze(['canonical', 'shorthand', 'markdown']);
const SHORTEST_TARGET_READ = { canonical: 'canonical', sigil: 'shorthand', off: 'markdown' };

/**
 * The target to write: the one asked for, but no shorter than the document reads. A
 * shorter form written into a document that has switched its register off would be
 * literal text there — the laws hold regardless of strict mode
 * (lift-lower-round-trip.md), so such a document keeps the longer form.
 */
function shortestRegisterRead(target, strictMode) {
  const asked = SERIALIZER_TARGETS.indexOf(target);
  const read = SERIALIZER_TARGETS.indexOf(SHORTEST_TARGET_READ[strictMode]);
  return SERIALIZER_TARGETS[Math.min(asked, read)];
}

/**
 * Join block-level nodes with blank lines. `where` is where the blocks stand: PROSE, or
 * TAG_CONTENT when they are a tag's pipe content (#562). Every block writer below is told it, and
 * tells the blocks it holds, so each of their texts is written for where it stands.
 */
function serializeBlocks(nodes, where = PROSE) {
  const parts = [];
  let previous; // the last node that wrote something: what this one will stand next to
  for (const n of nodes) {
    const s = serializeBlock(n, previous, where);
    if (s != null && s.length > 0) { parts.push(s); previous = n; }
  }
  return parts.join('\n\n');
}

function serializeBlock(node, previousSibling, where = PROSE) {
  switch (node.type) {
    // A paragraph shown as its tags alone (tagsShownBare; shape-tokens.md, "How an element shows") is written as those
    // tags, each where a block stands and one under the other, so it reads back as the one paragraph it was: a display
    // alone between blank lines is written as it was read.
    case 'paragraph':     return tagsShownBare(node)?.map((tag) => serializeTag(tag, /* block */ true, where)).join('\n')
      ?? serializeInline(node.children ?? [], where);
    case 'text':          return writeText(node.value ?? '', where, '\n', '\n'); // stray top-level text
    case 'thematicBreak': return '---';
    // A native blockquote is written by the tag writer, as the `<blockquote>` tag it reads
    // back as: one rule for both, so lift is idempotent by construction.
    case 'blockquote':    return serializeTag({ tagname: 'blockquote', content: node.children ?? [] }, /* block */ true, where);
    case 'enscribeTag':   return isListTag(node) ? serializeList(node, previousSibling, where) : serializeTag(node, /* block */ true, where);
    default:              return serializeAnywhere(node);
  }
}

/** The nodes written the same way wherever they stand: between paragraphs or inside one. */
function serializeAnywhere(node) {
  switch (node.type) {
    case 'html':               return verbatim(node, node.value ?? ''); // raw HTML verbatim
    case 'enscribeTagError':
    case 'enscribeParseError': return errorSource(node);
    default:                   return noSourceForm(node);
  }
}

/**
 * An error node, written back as source — so the error is still there, and still visible,
 * after a round trip (lift-lower-round-trip.md: a parse-error span is byte-preserved).
 * core/error-nodes.js names the two shapes. One carries its `source` and is written byte
 * for byte. The other is a long-form opener that parsed and then never closed: it keeps
 * the tag's fields and the raw text it swallowed, but not the opener's own source. So its
 * opener is written again from the fields — the same attributes, in this file's spelling,
 * not byte for byte — and the swallowed text follows as it was.
 */
function errorSource(node) {
  if (typeof node.source === 'string') return node.source;
  return `${longOpener(node)}>${node.content}`;
}

/**
 * Run `write` with this call's listener held back: the nodes written as markers are kept and
 * returned with what was written, not handed on. A writer that writes its nodes out of
 * document order, or in a form it may still throw away, hands them on itself (handOn), so the
 * caller hears of each marker written once, in document order.
 */
function withMarkersHeld(write) {
  const markers = [];
  const written = withCallState({ onNoSourceForm: (node) => markers.push(node) }, write);
  return { written, markers };
}
const handOn = (markers) => { for (const node of markers) CALL.onNoSourceForm?.(node); };

/**
 * A node with no source form: a type this serializer has no case for, or text written as it
 * stands that no form holds where it is (rawText, verbatim). It is never dropped and never guessed at
 * (principles.md, always-renders: nothing vanishes without a trace): a visible marker is
 * written where the node stood, so the gap shows in the document and breaks the
 * round-trip guard. The node is handed to the caller's listener, which makes the message
 * (always both channels). Nothing is printed from here: a message that bypasses the
 * diagnostics seam is the #463 bug.
 */
function noSourceForm(node) {
  CALL.onNoSourceForm?.(node);
  return `??serializer: no source form for a ${nameOfNode(node)}??`;
}

/** How a message names a node: a tag by its name, any other by its type. */
export const nameOfNode = (node) => (node.tagname ? `"${node.tagname}" tag` : `"${node.type}" node`);

/**
 * Serialize an inline node sequence to canonical Enscribe source, independent of
 * any in-flight `serializeCanonical` call: its own target, and no listener (a marker
 * written here is reported to no one — #526). Used by the JATS importer (#105) to
 * turn converted table-cell content (math / cite / note / formatting nodes) into
 * the inline source it embeds in a `<table csv parse-columns=…>` cell, which #21's
 * cell-parse plugin then re-parses to the same nodes on both render channels.
 *
 * @param {Array} nodes - inline mdast / enscribeTag nodes
 * @returns {string} canonical Enscribe inline source
 */
export function inlineToCanonicalSource(nodes) {
  return withCallState(NEW_CALL, () => serializeInline(nodes, PROSE));
}

/**
 * Serialize an inline node sequence (paragraph children, tag content), standing in `where`
 * (PROSE or TAG_CONTENT, at writeText), with `before` and `after` the characters on either
 * side of the whole sequence. A text is escaped by what stands on either side of it, and an
 * emphasis idiom is used only if its run forms between what stands on either side of it, so:
 * every other node is written first, then the tags that may take an emphasis idiom, then the
 * texts.
 */
function serializeInline(nodes, where = PROSE, before = '\n', after = '\n') {
  const list = (nodes ?? []).filter((n) => n != null);
  // Written out of document order, so each node's markers are held and handed on in order.
  const held = list.map(() => []);
  const writeNode = (i, write) => {
    const { written, markers } = withMarkersHeld(write);
    held[i] = markers;
    return written;
  };
  const beginsALine = (i) => (i === 0 ? before : list[i - 1].type === 'text' ? list[i - 1].value?.at(-1) : undefined) === '\n';
  const written = list.map((n, i) => (n.type === 'text' || emphasisMarker(n, where) ? null : writeNode(i, () => serializeInlineNode(n, where, beginsALine(i)))));
  // The character on one side of a node, as the reader will see it. A text's own character
  // stands for its escaped form: no escape turns a letter into anything else, or anything else
  // into a letter, and a letter or not is all the idiom's rule asks. A tag still to be written
  // stands as its idiom's marker; as a tag it would start with `<` and end with `>`, also not
  // letters.
  const edge = (j, at) => (written[j] ?? emphasisMarker(list[j], where) ?? list[j].value ?? '').at(at);
  const beside = (i, step, at, fallback) => {
    for (let j = i + step; j >= 0 && j < list.length; j += step) if (edge(j, at) !== undefined) return edge(j, at);
    return fallback;
  };
  list.forEach((n, i) => {
    if (written[i] === null && n.type !== 'text') {
      written[i] = writeNode(i, () => serializeTag(n, /* block */ false, where, { before: beside(i, -1, -1, before), after: beside(i, 1, 0, after) }));
    }
  });
  let out = '';
  list.forEach((n, i) => {
    if (written[i] !== null) { out += written[i]; return; }
    out += writeText(n.value ?? '', where, out === '' ? before : out.at(-1), firstCharacterAfter(list, written, i) ?? after);
  });
  for (const markers of held) handOn(markers);
  return out;
}

/** The first character written after node `i` of an inline sequence, or undefined at its end. */
function firstCharacterAfter(list, written, i) {
  for (let j = i + 1; j < list.length; j++) {
    const next = written[j] ?? list[j].value ?? ''; // a following text: its own first character
    if (next !== '') return next[0];
  }
  return undefined;
}

function serializeInlineNode(n, where, beginsALine) {
  switch (n.type) {
    // An importer's strong / emphasis: the same-line long form. The tag finder scans its
    // content for the closer, so its text is written as tag content is.
    case 'strong':      return `<b>${serializeInline(n.children, TAG_CONTENT, '>', '<')}</b>`;
    case 'emphasis':    return `<i>${serializeInline(n.children, TAG_CONTENT, '>', '<')}</i>`;
    // An importer's code span, in a table's cell the gate has not met: one backtick on each side
    // holds code with none in it; other code is written as the tag the gate makes of it.
    case 'inlineCode':  return /^[^`]+$/.test(n.value ?? '') ? `\`${n.value}\`` : serializeTag({ tagname: 'inline-code', content: n.value ?? '' }, /* block */ false, where);
    case 'break':       return '\n';
    case 'enscribeTag': return serializeTag(n, /* block */ false, where, undefined, beginsALine);
    default:            return serializeAnywhere(n);
  }
}

// ─── enscribeTag serialization ───────────────────────────────────────────────

// Where a tag stands at block position: alone on its lines.
const ON_ITS_OWN_LINE = Object.freeze({ before: '\n', after: '\n' });

/**
 * Write a tag node. `where` is where it stands (PROSE or TAG_CONTENT); `beside` the characters
 * on either side of it, which decide whether an emphasis idiom forms there; `beginsALine` whether it
 * begins a line of its paragraph, where a long form on lines of its own is read. Blocks it holds in
 * the long form stand where it stands: inside pipe content, a nested long form's `>` would still
 * end that content.
 */
function serializeTag(node, block, where = PROSE, beside = ON_ITS_OWN_LINE, beginsALine = false) {
  const tag = node.tagname;
  // An item's marker outside a list (lists.md, "Recognition"): written as its sign, as it was typed.
  if (tag === 'li' && node.form === 'item-marker') return `<${node.marker ?? 'li'}>`;
  if (tag === 'a' && CALL.asked !== 'canonical') node = linkAddressFirst(node);

  // The 'markdown' target: the inline elements that have a markdown idiom — exactly the tags
  // the gate reads each idiom as (`**x**` → <b>, `*x*` → <i>, `~~x~~` → <s>), so the idiom
  // reads back as the tag it was written for. Only the plain (attribute-free) cases
  // reduce; an id/class/kwarg has no markdown home, so those fall through to the
  // canonical/shorthand named form. So does a node the idiom would not read back as
  // (lift-lower-round-trip.md, "A Markdown idiom is used only where it forms"): the reader
  // would not keep its content's errors, or the run would not open and close.

  const marker = emphasisMarker(node, where);
  if (marker) {
    const content = unwrapParagraph(node.content);
    // The idiom's content stands where the idiom does, between its markers, inside a run of its
    // character. It is written before it is known whether the idiom forms, so its markers are
    // held until it does.
    const inside = { ...where, runs: [...(where.runs ?? []), marker[0]] };
    const { written: inner, markers } = withMarkersHeld(() => serializeInline(content, inside, marker[0], marker[0]));
    const idiom = marker + inner + marker;
    if (runForms(inner, beside.before, beside.after, marker[0]) && keepsItsErrors(content, idiom)) {
      handOn(markers);
      return idiom;
    }
  }

  // Raw-text content. The node itself says so — its content is a string, not parsed
  // children — and no list of tag names is consulted. Raw content is written between delimiters
  // it does not hold (escape-rules-spec.md, "Writing text back"; #488, #641, #649). A tag the
  // cipher map gives a sigil is written in the sigil where that holds the content, else in the
  // first other form that reads back. Any other tag goes in the long form, the one form a `>` in
  // the content does not end.
  if (typeof node.content === 'string') {
    // A body that may open with a child gives it to the reading (`leadingChildOf`: an exhibit, its <caption>): one an
    // attribute cannot hold goes back there, and so does one the reading set aside (a second caption).
    // The reading takes the child and no more, whatever follows it on its line (recursive-content-spec.md, "A body
    // kept as written"; reply 12 to session 41), so what is left of the body is written right after it, as it was: a
    // line ending where one followed the child, none where the body went on on its line. The body reads back the same,
    // and lift and lower write the same text each time they run.
    // Which parts go in the body is decided once, from the body as read, and kept (`partsInBody`): with the opening
    // written in, the body itself opens with a child.
    const inside = (node.parts ?? []).filter((p) => inBody(node, p));
    const opening = bodyChildSource(node, inside);
    if (opening) node = { ...node, content: opening + node.content, partsInBody: new Set(inside) };
    const raw = node.content;
    // With no attributes, the separator is written only where the reader would read the words before a `|` of the
    // content as attributes (signOf asks it).
    if (CALL.target === 'markdown' && node.contentHandler === 'code-block') {
      const idiom = fenceOf(node, block, where, { languageOnly: true });
      if (idiom !== undefined) return idiom;
    }
    const text = codeOnItsLines(node, raw) ? `\n${raw}` : raw;
    // A math sign takes no settings (#482), so a display with a label or a word is written as its named tag, below.
    const sign = signOf(node);
    if (sign !== undefined) return sign;
    if (Object.hasOwn(TAGNAME_TO_SIGIL, tag)) {
      // Content its sign does not hold beside the opener (sigilHolds) is written in the long form (#488), or where that
      // does not read back, in a sign that holds it there: set off by a space, as an inline code sign reads one.
      const signs = CALL.readsSigils && raw !== '' ? sigilForms(node, text).filter((sign) => signReadsAs(node, sign, text)) : [];
      const forms = [rawLongForm(node, block), ...signs];
      // A tag that begins a line of its paragraph is read there, where its opener alone on its line holds the paragraph
      // open (shorthand-syntax.md, "A tag that sits in a line of text"; #596), so it is asked there; elsewhere, in the line.
      return forms.find((form) => readsBack(form, block || beginsALine) && standsHere(form))
        ?? (node.contentHandler === 'code-block' ? fenceOf(node, block, where) : undefined) ?? noSourceForm(node);
    }
    if (raw !== '') return verbatim(node, rawLongForm(node, block));
  }

  // Apparatus / structural containers → multi-line long form holding blocks.
  if (BLOCK_CONTAINER_TAGS.has(tag) && Array.isArray(node.content)) {
    return `${longOpener(node)}>\n${serializeBlocks(node.content, where)}\n</${tag}>`;
  }

  // Section tags: the title is in `content` (a paragraph).
  if (SECTION_TAGS.has(tag)) {
    const titleContent = unwrapParagraph(node.content);
    const sectionLongForm = () => `${longOpener(node)}>${serializeInline(titleContent, TAG_CONTENT, '>', '<')}</${tag}>`;
    // A section has a shorter form only if the cipher map gives it a sigil.
    if (CALL.target !== 'canonical' && Object.hasOwn(TAGNAME_TO_SIGIL, tag)) {
      // markdown heading only when there are no attributes to carry; otherwise the
      // section sigil (which can hold them) is the closest reduction. The markdown
      // heading marker is the section's sigil itself (`##` ↔ `<## … ##>`). A heading whose
      // title the reader would not read with the same errors keeps the sigil, as the idioms
      // above keep their tag.
      if (CALL.target === 'markdown' && attrs(node) === '') {
        const { written: title, markers } = withMarkersHeld(() => serializeInline(titleContent, standing(HEADING, where), ' ', '\n'));
        const heading = `${TAGNAME_TO_SIGIL[tag]} ${title}`;
        if (keepsItsErrors(titleContent, heading)) {
          handOn(markers);
          return heading;
        }
      }
      // The sign's body is read as pipe content is (#796), so a title that holds text written as it stands is
      // written in the sign where it reads back there, else in the section's long form, as the pipe form is.
      return aroundVerbatim(titleContent, block, () => sigilForm(node, ` ${serializeInline(titleContent, SIGIL_TITLE)} `), sectionLongForm);
    }
    return aroundVerbatim(titleContent, block, () => `${opener(node)} | ${serializeInline(titleContent, TAG_CONTENT)}>`, sectionLongForm);
  }

  // Self-closing / attribute-only tags (no content): cite/xref (via @refs), hr, etc.
  // #457: a self-closing FRAMEABLE whose caption=/title= kwarg the gate lifted into a
  // <caption>/<title> CHILD arrives here with selfClosing===true but a non-empty content.
  // The bare `… />` form would drop that lifted child — the caption/title vanishes from
  // lift/lower output. So a self-closing node that HAS gained content yields to the
  // content-bearing path below; a genuinely empty self-closing tag still self-closes.
  if (node.selfClosing && !hasNonEmptyContent(node)) return `${opener(node)} />`;
  if (node.content == null) return `${longOpener(node)}>`;

  // Content-bearing tag. Pipe form for phrasing content, long form for blocks.
  const content = node.content;
  if (content === '') return `${opener(node)} |>`; // raw-text content that is empty
  const asUsual = () => (isPipeContent(content, block, tag) ? pipeForm(node) : longForm(node, block, where));
  // A tag that begins a line of its paragraph may also stand on lines of its own there, which hold blocks (#596).
  const onItsLines = beginsALine && !where.constructs.includes(TAG_CONTENT_CONSTRUCT) ? () => longForm(node, true, where) : undefined;
  return aroundVerbatim(content, block, asUsual, () => longForm(node, block, where), onItsLines);
}

/**
 * A run of blocks, and not the one paragraph that a tag's content unwraps. A paragraph shown as its tags alone
 * (tagsShownBare) is shown as blocks, so it counts as one.
 */
const isOneParagraphOfWords = (content) => content.length === 1 && content[0].type === 'paragraph' && !tagsShownBare(content[0]);
const holdsBlocks = (content) => content.some((n) => BLOCK_TYPES.has(n?.type)) && !isOneParagraphOfWords(content);

/**
 * `<tag attrs | content>`. Pipe content that holds blocks (inside a paragraph: a note of two
 * paragraphs, of a paragraph and a list, or of one code block, #562) is written as its blocks, a
 * blank line between them; one paragraph, or phrasing, is one run of phrasing. Either way it stands
 * in tag content (TAG_CONTENT), and so do the blocks it holds, so a `>` in any of their texts does
 * not close the tag, and each block's first text is written at the start of a line.
 */
function pipeForm(node) {
  const { content } = node;
  return `${opener(node)} | ${holdsBlocks(content) ? serializeBlocks(content, TAG_CONTENT) : serializeInline(unwrapParagraph(content), TAG_CONTENT)}>`;
}

/**
 * `<tag attrs>content</tag>` (lift-lower-round-trip.md, "Pipe content or the long form"). Inside a
 * paragraph the content follows the opener on its line and the closer follows the content; at block
 * position, opener and closer stand on lines of their own, and phrasing between them is one paragraph,
 * which the tag's content reads as its own.
 */
function longForm(node, block, where) {
  const { content, tagname } = node;
  if (!block) return `${longOpener(node)}>${holdsBlocks(content) ? `${serializeBlocks(content, TAG_CONTENT)}\n` : serializeInline(unwrapParagraph(content), TAG_CONTENT, '>', '<')}</${tagname}>`;
  const blocks = holdsPhrasing(content, tagname) ? [{ type: 'paragraph', children: content }] : content;
  return `${longOpener(node)}>\n${serializeBlocks(blocks, where)}\n</${tagname}>`;
}

/**
 * Write a tag around content that may hold text written as it stands (holdsVerbatim). Such a text is
 * not escaped, so it can hold what ends the form around it: a `>` in pipe content, the tag's own closer
 * in the long form. So the reader is asked (#488, #624): the form the tag is written in anyway,
 * `asUsual`, where that reads back; else its long form, in the line or (`onItsLines`) on lines of its
 * own; else, with no form that holds all of it, as usual with each text that pipe content does not hold
 * marked in its place, and the rest kept.
 */
function aroundVerbatim(content, block, asUsual, long, onItsLines) {
  if (CALL.inPipe || !holdsVerbatim(content)) return asUsual();
  const errors = errorsIn(unwrapParagraph(content));
  for (const write of [asUsual, long, onItsLines].filter(Boolean)) {
    const { written, markers } = withMarkersHeld(write);
    if (readsBack(written, block || write === onItsLines, errors)) {
      handOn(markers);
      return written;
    }
  }
  return withCallState({ inPipe: true }, asUsual);
}

/**
 * Is `form`, a tag's, read as one tag to its end where it stands, with no error in its content but
 * `errors`, its own? What ends it early leaves something after it, and what leaves something open in
 * it (code that shows a sigil's opener, in pipe content) takes the next paragraph in.
 */
function readsBack(form, block, errors = []) {
  const before = block ? '' : 'a ';
  const blocks = reader().parse(`${before}${form}\n\nz`).children;
  const read = blocks[0].type === 'paragraph' ? blocks[0].children : blocks;
  const tag = read[block ? 0 : 1];
  return blocks.length === 2 && tag?.type === 'enscribeTag' && tag.position.end.offset === before.length + form.length
    && errorsIn([tag.content].flat()).every((error) => errors.includes(error));
}

/** Does `written`, text as it stands, stand where this call writes: anywhere, or in pipe content (CALL.inPipe)? */
const standsHere = (written) => !CALL.inPipe || readsBack(`<b | ${written}>`, /* block */ false);

/** A node's text as it stands, or, where that cannot stand, its marker. */
const verbatim = (node, written) => (standsHere(written) ? written : noSourceForm(node));

/**
 * Does the tag's sigil hold this raw content? Not where the content holds the sigil's closer, and not
 * where the sigil's own character would stand beside its opener (`` <``lead`> `` opens no `` <` ``):
 * content that begins with it, or is empty.
 */
function sigilHolds(tag, raw) {
  if (!CALL.readsSigils || !Object.hasOwn(TAGNAME_TO_SIGIL, tag)) return false;
  const sigil = TAGNAME_TO_SIGIL[tag];
  return raw !== '' && !raw.startsWith(sigil[0]) && !raw.includes(`${sigil}>`);
}

/**
 * The raw-text tag written in its sign, or undefined where no sign holds it. The one statement of when a raw node is
 * written in its sign: serializeTag writes the sign it gives, and holdsVerbatim counts every other raw node as text
 * written as it stands, so the two cannot disagree. A sign holds the node where it holds the content (sigilHolds) and
 * reads back as the node, its settings and its content (signReadsAs): with no separator where the reader reads the
 * content whole, else with one (escape-rules-spec.md, "Writing text back"). A math sign takes no settings and reads
 * every `|` as the formula's (#482), so a math tag with settings has no sign.
 */
function signOf(node) {
  const raw = node.content;
  if (typeof raw !== 'string' || !sigilHolds(node.tagname, raw)) return undefined;
  const text = codeOnItsLines(node, raw) ? `\n${raw}` : raw;
  return sigilForms(node, text).find((sign) => signReadsAs(node, sign, text));
}

/**
 * Each way of writing a tag in its sign, the plainest first: with no separator, or with one; its settings after a space
 * or right after the sign; its content as it is, or with one more space at each side. Which of them reads back is the
 * grammar's (signReadsAs): an inline code sign takes settings only right after its back-tick, and reads one space at each
 * side of its code as its own, as Markdown reads a code span (shorthand-syntax.md, the sentence on the code sign).
 */
function sigilForms(node, content) {
  const spaced = ` ${content} `;
  // A `{` right after an inline code sign's back-tick is kept for code that runs (#353), so a form whose code begins so
  // is tried last: code that does not run is written set off by a space. Where no other form reads back (a math sign's
  // formula that begins with `{`), it is the form.
  const kept = (form) => form.startsWith(`<${TAGNAME_TO_SIGIL[node.tagname]}{`);
  return sortKept([
    sigilForm(node, content), sigilForm(node, spaced),
    sigilForm(node, content, true), sigilForm(node, spaced, true),
    // Settings right after the sign, a space after the bar as after any tag's: the code as it is where it begins with a
    // space, else set off by a space at each side, which the reader takes as the sign's own.
    ...(attrs(node) ? (content.startsWith(' ') ? [content, spaced] : [spaced, content]).map((body) => sigilForm(node, body, true, true)) : []),
  ], kept);
}

/** The forms in their order, those `kept` says to keep back last. */
const sortKept = (forms, kept) => [...forms.filter((form) => !kept(form)), ...forms.filter(kept)];

/**
 * Does the sign, as written, read back as the node: its attributes, and the text it was given as its content? Which
 * signs take settings, and where a `|` separates, is the grammar's (a code or heading sign takes settings, a math sign
 * takes none, so a bar in it is the formula's: shorthand-syntax.md; #482), stated once there and asked here.
 */
function signReadsAs(node, written, text) {
  let read;
  try {
    read = parseTag(written);
  } catch {
    return false;
  }
  return attrs(read) === attrs(node) && read.content === text;
}

/**
 * Does this code block's text stand on lines of its own, after its opener's line? The reader drops the line
 * break after a code block's opener wherever the opener stands, in the sign as in the long form
 * (shorthand-syntax.md, "Sigil-tag and DSL-tag verbatim content"; #480), so where the text has lines, one is
 * written, in a line as at block position: the code stands on the lines after the opener and reads back as it
 * was, a blank first line included. A sign on one line stays on one line.
 */
const codeOnItsLines = (node, raw) => node.contentHandler === 'code-block' && raw.includes('\n');

/**
 * `<tag attrs>raw text</tag>` — the long form. In a line it follows its opener and its closer
 * follows it. At block position text of several lines sits on lines of its own (the reader drops
 * the first line break of a code block's text, so there one is always written).
 */
function rawLongForm(node, block) {
  const raw = node.content;
  if (!codeOnItsLines(node, raw) && (!block || !raw.includes('\n'))) return `${longOpener(node)}>${raw}</${node.tagname}>`;
  const before = codeOnItsLines(node, raw) || !raw.startsWith('\n') ? '\n' : '';
  return `${longOpener(node)}>${before}${raw}${raw.endsWith('\n') ? '' : '\n'}</${node.tagname}>`;
}

/** Reconstruct the opening `<tagname …attrs` (no closing `>`). */
function longOpener(node) {
  return '<' + node.tagname + attrs(node, true);
}

function opener(node) {
  return '<' + node.tagname + attrs(node);
}

/**
 * A tag node's attributes as source: each one with its leading space, '' when there are none.
 *
 * This is THE statement of which node fields are attributes. The named opener and every
 * sigil form write through it, so no form can carry fewer attributes than another.
 * serialize-canonical.test.js binds it to the tag-node factory (defaultEnscribeTagAttrs):
 * a field added there must be written here, or be declared not an attribute there.
 * (A native mdast `list` is not a tag node and has no attribute block: listConstruct
 * writes its arguments from the list node's own fields.)
 */
function attrs(node, beforeClose = false) {
  const interior = ARGUMENT_INTERIORS.get(node.tagname);
  const write = (tag) => genericAttrs(tag, beforeClose);
  return interior ? interior(node, write) : write(node);
}

// A tag whose arguments region is its own language (shorthand-syntax.md §"Per-tag argument
// interiors") has that region written by the module that reads it; this file holds no
// knowledge of any such language. One tag has one today.
const ARGUMENT_INTERIORS = new Map([['cite', citeArgsSource]]);

/**
 * A link written with its address as its first word, `<a https://example.org | …>`, as `lower` writes it in any
 * document (lift-lower-round-trip.md, "A link's address as its first word"), or the link as it is. Kept only where it
 * reads back as itself: the grammar reads the opener, and the gate's own step, `readLinkTarget`, places the address;
 * the attributes must come back the same, in the same order.
 */
function linkAddressFirst(node) {
  const href = node.kwargs?.href;
  if (typeof href !== 'string' || (node.positional?.length ?? 0) > 0) return node;
  const { href: _address, ...kwargs } = node.kwargs;
  const short = { ...node, positional: [href], kwargs };
  let read;
  try {
    read = readLinkTarget(parseTag(`<a${genericAttrs(short)}>`));
  } catch {
    return node;
  }
  return genericAttrs(read) === genericAttrs(node) ? short : node;
}

/** The attributes every tag shares, each field written by its generic rule. */
function genericAttrs(node, beforeClose = false) {
  // A final bare slash would turn the opener into a self-closing tag (#962).
  let lastValue;
  const setting = (value) => {
    lastValue = oneLine(value);
    return kwargValue(lastValue);
  };
  let s = '';
  if (node.id) s += ' #' + node.id;
  for (const c of node.classes ?? []) s += ' .' + c;
  for (const r of node.atRefs ?? []) s += ' @' + r;
  // A positional is a word, or a bracketed list of values (`[a, b]`).
  for (const p of node.positional ?? []) s += ' ' + (Array.isArray(p) ? `[${p.map((v) => listItem(oneLine(v))).join(', ')}]` : p);
  for (const [k, v] of Object.entries(node.kwargs ?? {})) {
    // The gate's second home for a flag: it keeps some flags in `kwargs` as real booleans
    // (a structured child's `+corresponding`). Written back as the flag it was — the inverse
    // of the gate's move, not a repair of it. TRACKED in #490 (finding F4): the gate has two
    // homes for a flag; this line goes when it has one.
    s += typeof v === 'boolean' ? flag(k, v) : ` ${k}=${setting(v)}`;
  }
  // What an element carries beside a body kept as written (a caption, a title read from an attribute: `parts`) is
  // written back as the attribute of its name, its content as text (lift-lower-round-trip.md, "Captions, titles and
  // names"), so that it reads back through both readings of such an attribute (escape-rules-spec.md).
  for (const part of node.parts ?? []) {
    const attribute = contentAttributesOf(node.tagname).find(([, child]) => child === part?.tagname)?.[0];
    if (attribute && !inBody(node, part)) s += ` ${attribute}=${setting(partSource(part))}`;
  }
  for (const [k, v] of Object.entries(node.booleans ?? {})) s += flag(k, v);
  if (beforeClose && s.endsWith('/') && lastValue) {
    return s.slice(0, -lastValue.length) + bareOrQuoted(lastValue, () => false);
  }
  return s;
}

/**
 * The source of a part's content, on one line, as an attribute holds it: a phrasing part's words, or the one paragraph
 * of a caption. A part of more than one block has no such form. The one reading that makes one is a body that opens
 * with such a child (`leadingChildOf`: an exhibit, its <caption>), and that child is written back there
 * (inBody, bodyChildSource); an importer gives a caption one paragraph (`table-caption-blocks`). Should another come, it
 * is the marker of a node with no source form (noSourceForm).
 */
const PART_BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'code', 'math', 'table', 'thematicBreak']);
/** A block of a part's content: a Markdown block, or a list, which is the `<list>` tag from the gate on (#484). */
const isPartBlock = (c) => PART_BLOCKS.has(c?.type) || isListTag(c);
const fitsAnAttribute = (part) => {
  const content = Array.isArray(part.content) ? part.content : [];
  return !content.some(isPartBlock) || (content.length === 1 && content[0].type === 'paragraph');
};
function partSource(part) {
  const content = Array.isArray(part.content) ? part.content : [];
  if (!content.some(isPartBlock)) return serializeInline(content, PROSE);
  if (content.length === 1 && content[0].type === 'paragraph') return serializeInline(content[0].children ?? [], PROSE);
  return noSourceForm(part);
}
/**
 * A part written back at the head of the body, not as an attribute: a child the body may open with, which an attribute
 * cannot hold, or one whose body goes on to open with another of its name (two `<caption>`s, the second a row of data):
 * written as an attribute, it would leave the second first, to be read as the child next time.
 */
function inBody(node, part) {
  if (node.partsInBody) return node.partsInBody.has(part);
  if (part?.tagname == null || leadingChildOf(node) !== part.tagname) return false;
  if (!fitsAnAttribute(part)) return true;
  // Not where a child was set aside: it is written first, and keeps that place, so the next one is a row of data again.
  return !(node.setAside?.length) && opensWithTag(node.content, part.tagname);
}
/**
 * The child a body opens with, written back where the reading took it from (its long form), or ''. A child the reading
 * set aside, because an attribute gave one already (recursive-content-spec.md, "One of each"), opened the body too: it
 * is written back there, so that the document keeps what its author wrote, and reads back to the same page.
 */
function bodyChildSource(node, inside) {
  // A child set aside is written as its author wrote it (`writtenAs`): the gate does not read a child no page shows.
  const children = [...(node.setAside ?? []), ...inside];
  return children.map((child) => child.writtenAs ?? `<${child.tagname}>\n${serializeBlocks(child.content, PROSE)}\n</${child.tagname}>`).join('\n');
}

const flag = (name, on) => ` ${on === false ? '-' : '+'}${name}`;

/**
 * The sigil spelling of a tag the cipher map has a sigil for: `<SIGIL attrs | content SIGIL>`.
 * The first `|` separates attributes from content. It is written when there are attributes,
 * and where it is asked for (needsSeparator: signOf asks for it where the reader would read the content's
 * words before a `|` as attributes) — with no attributes that leaves an empty attribute region
 * (`<# | a | b #>`), which a heading sign reads as none. An inline code sign reads a bar after a space as code, and a
 * math sign every `|` as the formula's (#482): signOf asks signReadsAs, which refuses those forms. `tight` writes the
 * attributes right after the sign, with no space, as an inline code sign takes them.
 */
function sigilForm(node, content, needsSeparator = false, tight = false) {
  const sigil = TAGNAME_TO_SIGIL[node.tagname];
  const a = tight ? attrs(node).trimStart() : attrs(node);
  return a || needsSeparator ? `<${sigil}${a} |${content}${sigil}>` : `<${sigil}${content}${sigil}>`;
}

// ─── the list, written from its tag ──────────────────────────────────────────

/** The `<list>` tag: from the gate on, every list in any spelling (lists.md, "One shape"; #484). */
const isListTag = (node) => node?.type === 'enscribeTag' && node.tagname === 'list';

/**
 * A list. The `markdown` target keeps the bare `- item` / `1. item` idiom when the idiom holds this list (round-trip
 * law 6: a shorter form only if it reads back as the same node). The idiom holds a list's items and an ordered list's
 * start, and nothing else: not `marker=`, `reversed`, an id or a class. And it cannot hold a list right after a list
 * of the same kind: Markdown has no way to end one list and begin another, so the two would read back as one. Such a
 * list, and every list in the canonical and shorthand targets, is written as the `<list>` construct, its items begun
 * by markers (notes/specs/lists.md).
 */
function serializeList(node, previousSibling, where = PROSE) {
  const ordered = node.booleans?.ordered === true;
  const followsItsOwnKind = isListTag(previousSibling) && (previousSibling.booleans?.ordered === true) === ordered;
  if (CALL.target === 'markdown' && idiomHolds(node) && !followsItsOwnKind) return serializeMarkdownList(node, where);
  return listConstruct(node, where);
}

/**
 * Whether Markdown's idiom holds the list's attributes: at most its flag `ordered`, and an ordered list's start; and
 * no item's (an id or a class written on `<li | …>`).
 */
function idiomHolds(node) {
  const ordered = node.booleans?.ordered === true;
  const { start, ...otherSettings } = node.kwargs ?? {};
  const otherFlags = Object.entries(node.booleans ?? {}).filter(([name, on]) => name !== 'ordered' && on !== false);
  return !node.id && !(node.classes?.length) && !(node.positional?.length) && !Object.keys(otherSettings).length
    && !otherFlags.length && (start == null || (ordered && /^\d+$/.test(String(start))))
    && (node.content ?? []).every((item) => !genericAttrs(item));
}

/** The `<list …>` construct, its attributes written as every tag's are, standing in `where`. */
function listConstruct(node, where = PROSE) {
  const items = (node.content ?? []).filter((item) => item?.tagname === 'li').map((item) => serializeListItem(item, where));
  return `<list${genericAttrs(node)}>\n${items.join('\n')}\n</list>`;
}

/** Markdown's list (`- item` / `N. item`), the `markdown` target, standing in `where`. */
function serializeMarkdownList(node, where = PROSE) {
  const ordered = node.booleans?.ordered === true;
  let number = ordered ? Number.parseInt(String(node.kwargs?.start ?? 1), 10) : 0;
  const items = (node.content ?? []).filter((item) => item?.tagname === 'li').map((item) => {
    const marker = ordered ? `${number++}. ` : '- ';
    const body = serializeBlocks(item.content ?? [], where);
    // A further line belongs to the item only when it is indented to where the item's
    // text starts, which is the width of its marker (two for `- `, three for `1. `).
    const indent = ' '.repeat(marker.length);
    return marker + body.split('\n').map((l, i) => (i === 0 ? l : indent + l)).join('\n');
  });
  return items.join('\n');
}

/**
 * One item, begun by its marker: its first paragraph rides the `<li>` marker line; any further block follows on lines
 * of its own, after a blank line, and a nested list on the next line (an item runs to the next item's start). An item
 * with attributes (an id, a class) is begun `<li #id | words>`, its first paragraph after the bar, the one form of an
 * item that holds them; its further blocks follow as any item's do. Its texts stand where its list does (`where`).
 */
function serializeListItem(item, where = PROSE) {
  const blocks = item.content ?? [];
  const attributes = genericAttrs(item);
  const out = [];
  let rest = blocks;
  if (blocks[0]?.type === 'paragraph') {
    // After a bar the words stand in a tag's content, where `>` ends it (TAG_CONTENT, as a title's pipe form has it).
    out.push(attributes ? `<li${attributes} | ${serializeInline(blocks[0].children ?? [], TAG_CONTENT)}>`
      : `<li> ${serializeInline(blocks[0].children ?? [], where)}`);
    rest = blocks.slice(1);
  } else {
    out.push(attributes ? `<li${attributes} | >` : '<li>'); // the item opens with a block (a nested list, a code block)
  }
  for (const block of rest) {
    // A nested list, on its own lines: inside a `<list>` a Markdown marker (`- x`) begins an item of that same list
    // (lists.md, the three item markers are one), so the idiom cannot nest here.
    if (isListTag(block)) out.push(listConstruct(block, where));
    else out.push('', serializeBlock(block, undefined, where));
  }
  return out.join('\n');
}

/**
 * A code block as a Markdown fence, or undefined where the fence does not hold it here (escape-rules-spec.md,
 * "Writing text back"; #480). A fence stands only at block position, outside a tag's content, where a `>` or a
 * closing tag in its text ends nothing, and only in a document that reads Markdown. Its first line is the
 * block's attributes as `attrs` writes them, which the gate reads as the sign's opener; `languageOnly`, for the
 * Markdown target's idiom, asks for at most a language there, as a heading idiom holds no attributes. It is kept
 * only where the gate reads the same code block back from it: its text, and its attributes as `attrs` writes them.
 */
function fenceOf(node, block, where, { languageOnly = false } = {}) {
  if (!block || !CALL.readsMarkdown || where?.constructs.includes(TAG_CONTENT_CONSTRUCT)) return undefined;
  const line = attrs(node).trim();
  if (languageOnly && line !== (node.positional?.[0] ?? '')) return undefined;
  const raw = node.content;
  const written = fence(line, raw.replace(/\n$/, ''));
  const back = [];
  discover(liftToCanonicalMdast(written), new Map([['code-block', (found) => back.push(found)]]));
  return back.length === 1 && back[0].content === raw && attrs(back[0]) === attrs(node) && standsHere(written) ? written : undefined;
}

// A code block's fence is one backtick longer than the longest run of backticks that starts a
// line of the code (after at most three spaces, as a closing fence may), and never shorter than
// three: a fence ends at such a line as long as its own, so a shorter fence would end the block
// at a fence its code shows (escape-rules-spec.md, "Writing text back"; #641). It is the rule of
// Pandoc's writer. Exported for the docs pages a script writes in Markdown (scripts/gen-samples.mjs), so a code block
// there is fenced by the same rule.
export function fence(lang, value) {
  const longest = Math.max(0, ...[...value.matchAll(/^ {0,3}(`+)/gm)].map((m) => m[1].length));
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  return ticks + (lang ?? '') + '\n' + value + '\n' + ticks;
}

// ─── helpers ─────────────────────────────────────────────────────────────────

/** A section/fig/etc. title arrives wrapped in a paragraph; unwrap to inline. */
function unwrapParagraph(content) {
  if (Array.isArray(content) && content.length === 1 && content[0].type === 'paragraph') {
    return content[0].children ?? [];
  }
  return content ?? [];
}

// The emphasis idioms by the tag the gate reads each as. The gate exports no table of that
// pairing (header: `b`, `i`, `s`), so it is repeated here.
const EMPHASIS_IDIOMS = new Map([['b', '**'], ['i', '*'], ['s', '~~']]);

/**
 * The marker of the emphasis idiom this node may be written in, where it stands, or undefined.
 * Not inside an idiom of the same character: the two runs would be read as one (`*a*1*.*`).
 */
function emphasisMarker(node, where) {
  if (CALL.target !== 'markdown' || node?.type !== 'enscribeTag' || attrs(node) !== '') return undefined;
  const marker = EMPHASIS_IDIOMS.get(node.tagname);
  return marker && !(where?.runs ?? []).includes(marker[0]) ? marker : undefined;
}

/**
 * Does the Markdown reader read `written` (an idiom or a heading) with the same error nodes as
 * the content it was written from? An error is read where it stands: `\z` is an error only in
 * tag content, so inside `**…**` it is two characters; an unclosed `^{` is one in prose too, and
 * runs to the end of its line. So the reader is asked, as grammarReads asks the grammar.
 */
function keepsItsErrors(content, written) {
  const own = errorsIn(content);
  return own.length === 0 || errorsIn(reader().parse(written).children).join('\n') === own.join('\n');
}

/** The source of each error node in phrasing, in order; not inside a tag, whose content is its own. */
function errorsIn(nodes) {
  const found = [];
  for (const n of nodes ?? []) {
    if (n?.type === 'enscribeParseError' || n?.type === 'enscribeTagError') found.push(errorSource(n));
    else if (n?.type !== 'enscribeTag' && Array.isArray(n?.children)) found.push(...errorsIn(n.children));
  }
  return found;
}

/**
 * Does an emphasis run of `markerCharacter` (`*`, `**` or `~~`) around `inner` open and close,
 * with `before` and `after` the characters outside it? Both of its ends must (runEndForms).
 */
function runForms(inner, before, after, markerCharacter) {
  if (inner === '') return false;
  const ends = [[before, inner.codePointAt(0)], [after, [...inner].at(-1).codePointAt(0)]];
  return ends.every(([outside, inside]) => runEndForms(outside, inside, markerCharacter));
}

/**
 * One end of an emphasis run, between the character `outside` it and the code point `inside`
 * it — CommonMark's flanking rule, which the reader decides with this same classifier
 * (micromark's attention construct for `*`, GFM's strikethrough for `~`): a letter inside
 * forms; whitespace inside never does; punctuation inside forms only when what stands outside
 * is not a letter.
 */
function runEndForms(outside, inside, markerCharacter) {
  // A run's own character beside it joins it: the two are one run (`*a**b*`).
  if (outside === markerCharacter || String.fromCodePoint(inside) === markerCharacter) return false;
  const insideGroup = classifyCharacter(inside);
  if (insideGroup === undefined) return true;
  if (insideGroup === WHITESPACE_GROUP) return false;
  return classifyCharacter(outside === undefined ? null : outside.codePointAt(0)) !== undefined;
}
const WHITESPACE_GROUP = classifyCharacter(32); // the classifier's group for a space

/** True when a node carries real content to serialize — a non-empty child array or a
 *  non-empty opaque string. A self-closing node with this has gained lifted content
 *  (a caption/title child from a `caption=`/`title=` kwarg) and must not serialize as
 *  `… />`, which would drop it (#457). Empty array / empty string / null → no content. */
function hasNonEmptyContent(node) {
  const c = node.content;
  if (Array.isArray(c)) return c.length > 0;
  if (typeof c === 'string') return c.length > 0;
  return false;
}

/**
 * Can this content be the pipe content of one tag (`<tag | …>`), or does it need the long
 * form with each child on its own lines? Read from the content itself and from where the
 * tag sits (lift-lower-round-trip.md, "Pipe content or the long form"); no list of tag names
 * is kept here:
 *   - inside a paragraph it is always pipe content. The paragraph is held while a tag in it
 *     is open, across blank lines (#562; shorthand-syntax.md, "A tag holds its paragraph
 *     open"), and a multi-line long form is read at block position only, so pipe content is
 *     the one form that reads back there, whether it holds blocks or not;
 *   - at block position, one paragraph (or nothing) is pipe content;
 *   - content that holds a block needs the long form, the one form that holds blocks there;
 *   - content that holds phrasing is pipe content. A tag that sits in a line of text (its
 *     vocabulary entry declares `source_position: inline`; the set is the vocabulary's,
 *     derived by the engine as INLINE_TAGNAMES) is phrasing (`<dt | <kbd | Ctrl><kbd | V>>`),
 *     since on a line of its own it would be paragraph text (shorthand-syntax.md, "A tag that
 *     sits in a line of text", #483). No reader leaves such a tag bare at block position, in any
 *     spelling (#596), so it is never written as a block;
 *   - what is left holds only block tags, raw HTML and tag errors, and at block position each
 *     child goes on its own line, where it reads back as that same direct child.
 * Where the content holds text written as it stands, this is the form tried first (aroundVerbatim).
 */
function isPipeContent(content, atBlockPosition, tag) {
  if (!atBlockPosition) return true;
  if (content.length === 0) return true;
  if (isOneParagraphOfWords(content)) return true;
  return holdsPhrasing(content, tag);
}

/** Content that holds no block and holds phrasing: a run of words, which one paragraph holds. */
function holdsPhrasing(content, tag) {
  if (content.some((n) => BLOCK_TYPES.has(n?.type) || isListTag(n))) return false;
  return content.some((n) => PHRASING_TYPES.has(n?.type) || sitsInALine(n));
}

/**
 * Does this content hold text written as it stands, anywhere in it, a nested tag's content included: raw
 * HTML, or raw text its tag's sigil does not hold (a sigil is read whole wherever it stands)?
 */
function holdsVerbatim(nodes) {
  return (nodes ?? []).some((n) => n?.type === 'html'
    || (n?.type === 'inlineCode' && (n.value ?? '').includes('`'))
    || (Array.isArray(n?.children) && holdsVerbatim(n.children))
    || (n?.type === 'enscribeTag' && (typeof n.content === 'string' ? n.content !== '' && signOf(n) === undefined : holdsVerbatim(n.content))));
}

/** A tag that sits in a line of text (`source_position: inline`): phrasing wherever it stands. */
const sitsInALine = (node) => node?.type === 'enscribeTag' && INLINE_TAGNAMES.has(node.tagname);

// The node types that stand only between paragraphs (blocks), and only inside one
// (phrasing); and a list, the `<list>` tag from the gate on (isListTag), which stands only between paragraphs. A parse error is phrasing: the grammar raises it while it scans pipe
// content, and its source is an error only there. A tag that sits in a line of text is
// phrasing too (sitsInALine). Any other tag, raw HTML and a tag error can stand in either
// place, so they are in neither set.
const BLOCK_TYPES = new Set(['paragraph', 'blockquote', 'thematicBreak']);
const PHRASING_TYPES = new Set(['text', 'strong', 'emphasis', 'inlineCode', 'break', 'enscribeParseError']);

/**
 * An attribute value as source. Bare is the house style of canonical output
 * (`<meta type=article>`, `<list ordered start=3>`); a value is quoted only when its bare
 * spelling would not read back as itself. The grammar's own parser is asked — no copy of
 * its value rules is kept here to drift from them — and it is asked about the place the
 * value will stand in: after `name=`, or as an item of a bracketed list with another item
 * after it. A list item is held to the `name=` rule as well: the list-item rule alone takes
 * spaces, `|`, `<` and `>`, which the tag finder — a stage ahead of the grammar — ends the
 * attributes or the tag on.
 */
const readsBareAfterEquals = (s) => grammarReads(`k=${s}`, 'kwargs', { k: s });
export const kwargValue = (v) => bareOrQuoted(v, readsBareAfterEquals);
const listItem = (v) => bareOrQuoted(v, (s) => readsBareAfterEquals(s) && grammarReads(`[${s}, x]`, 'positional', [[s, 'x']]));

function bareOrQuoted(v, readsBackBare) {
  const s = String(v ?? '');
  if (readsBackBare(s)) return s;
  // Quoted (escape-rules-spec.md, "Writing a value back"; #573): with `"`, or `'` when the value holds `"` and no `'`.
  // That quote mark, and a backslash before it, before another backslash or at the end, take a backslash before them.
  const q = s.includes('"') && !s.includes("'") ? "'" : '"';
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === q) out += '\\' + c;
    else if (c === '\\' && (i + 1 === s.length || s[i + 1] === '\\' || s[i + 1] === q)) out += '\\\\';
    else out += c;
  }
  return q + out + q;
}

/**
 * A value as one line: a line break in it has no spelling, and is written as a space (escape-rules-spec.md, "Escapes
 * in attributes"; #573). A tree the gate has met holds none (normalize-to-canonical says so there); text written
 * before the gate, a table's cell an importer writes as source, may, and its line break is written as a space, unsaid.
 */
function oneLine(v) {
  return typeof v === 'string' ? v.replace(/\r\n|\r|\n/g, ' ') : v;
}

/**
 * Does the grammar read the attribute `source` back as exactly `expected` in the tag-node
 * field `field`? A spelling the parser cannot read makes it throw (that is how a Peggy
 * parser says "no"), or come back cut short (`a,b` → `a`) or as some other attribute
 * (`@fig:x` → an @ref); each is a "no".
 */
function grammarReads(source, field, expected) {
  let tag;
  try {
    tag = parseTag(`<x ${source}>`);
  } catch {
    return false;
  }
  return JSON.stringify(tag[field]) === JSON.stringify(expected);
}

// ─── text ────────────────────────────────────────────────────────────────────

/**
 * Where a text stands, as writing it needs to know (escape-rules-spec.md, "Writing text back"):
 * the Markdown writer's names for the constructs around it, which its rules for unsafe
 * characters are keyed on. Tag content (pipe content, a title, a same-line long form) is in
 * Enscribe's construct of its own, where `>` ends the content; a sigil's title in one more,
 * where the first `|` ends the sigil's attributes (shorthand-syntax.md, the sigil form;
 * sigilForm). Each place a text is written from starts a block: a paragraph, tag content, an
 * `<li>` line and a table cell are each read as a document, so their first text is at the
 * start of a line.
 */
const TAG_CONTENT_CONSTRUCT = 'enscribeTagContent';
const SIGIL_TITLE_CONSTRUCT = 'enscribeSigilTitle';
const PROSE = Object.freeze({ constructs: ['paragraph', 'phrasing'] });
const TAG_CONTENT = Object.freeze({ constructs: ['paragraph', 'phrasing', TAG_CONTENT_CONSTRUCT] });
const SIGIL_TITLE = Object.freeze({ constructs: [...TAG_CONTENT.constructs, SIGIL_TITLE_CONSTRUCT] });
// A Markdown heading's title (`## x`): in the writer's heading, where a closing `#` run is read.
const HEADING = Object.freeze({ constructs: ['headingAtx', 'phrasing'] });

/**
 * A place `context` (HEADING, say), standing where a block stands (`where`): inside tag content
 * it is in tag content too, where `>` ends that content. The block writers say where a block
 * stands; this adds no character and no rule of its own.
 */
function standing(context, where) {
  const inTagContent = where?.constructs.includes(TAG_CONTENT_CONSTRUCT);
  return inTagContent && !context.constructs.includes(TAG_CONTENT_CONSTRUCT)
    ? Object.freeze({ constructs: [...context.constructs, TAG_CONTENT_CONSTRUCT] })
    : context;
}

/**
 * Write `text` so that every reader at its position reads it back as the same text.
 * `before` and `after` are the characters written on either side of it.
 *
 * Enscribe's half writes one character itself: `\`, the escape character, as `\\` everywhere
 * (escape-rules-spec.md). The text is split at it, and every piece between goes to the
 * Markdown writer (markdownEscape), told what stands on either side of it.
 */
function writeText(text, where, before, after) {
  const pieces = String(text).split('\\');
  let out = '';
  pieces.forEach((piece, i) => {
    if (i > 0) out += '\\\\';
    const next = i + 1 < pieces.length ? '\\' : after;
    out += markdownEscape(piece, where, out === '' ? before : out.at(-1), next);
  });
  return out;
}

/**
 * The Markdown half: the writer's own escape function (`state.safe`), for one piece of text
 * in the constructs `where` names, with the characters on either side of it. Its knowledge of
 * where a character forms Markdown — at a line start, mid-line, at a heading's end — is the
 * writer's, configured as the reader is (writerExtensions). Nothing here lists a character.
 */
function markdownEscape(piece, where, before, after) {
  if (piece === '') return '';
  let written = '';
  toMarkdown({ type: 'enscribeText', value: piece }, {
    extensions: writerExtensions(),
    handlers: {
      enscribeText(node, _parent, state) {
        const exits = where.constructs.map((name) => state.enter(name));
        written = state.safe(node.value, { before, after });
        for (const exit of exits.reverse()) exit();
        return written;
      },
    },
  });
  return written;
}

/**
 * The writer's extensions, as the reader is configured:
 *   - the extensions the reader's own processor carries for the writer (remark-math and
 *     remark-gfm each put theirs on the processor that reads), so the writer escapes for
 *     exactly the Markdown the reader reads;
 *   - Enscribe's: every character that starts an Enscribe construct, read from the keys of
 *     the parser's construct table — in text (`<`, `^`, `_`) anywhere, at the start of a
 *     line those of its block constructs — and in tag content the `>` that would end it, in
 *     a sigil's title the `|` that would end its attributes.
 * Built once, on first use.
 */
let WRITER_EXTENSIONS;
function writerExtensions() {
  if (WRITER_EXTENSIONS) return WRITER_EXTENSIONS;
  const { text, flow } = enscribeSyntax();
  const starts = (constructs, pattern) => Object.keys(constructs).map((code) => ({ character: String.fromCharCode(Number(code)), ...pattern }));
  WRITER_EXTENSIONS = [
    ...(reader().data('toMarkdownExtensions') ?? []).map(withoutUndefinedKeys),
    { unsafe: [
      ...starts(text, { inConstruct: 'phrasing' }),
      ...starts(flow, { atBreak: true }),
      { character: '>', inConstruct: TAG_CONTENT_CONSTRUCT },
      { character: '|', inConstruct: SIGIL_TITLE_CONSTRUCT },
    ] },
  ];
  return WRITER_EXTENSIONS;
}

/** The reader's processor: the pipeline that reads Enscribe source. Built once, on first use. */
let READER;
const reader = () => (READER ??= buildEnscribePipeline({}).freeze());

/**
 * TOLERATED STOPGAP (coding-conventions.md §7: a third party's fixed behaviour). mdast-util-math
 * (3.0.0) declares its `$` pattern as `{ character: '$', after: undefined, … }` when a single
 * `$` opens math, and the writer's safe() in mdast-util-to-markdown before 2.2.2 asks
 * `'after' in pattern`. So it takes `$` for a character escaped only because of the one after
 * it, and skips its escape when that one is escaped anyway: `$_` is written `$\_`, which opens
 * inline math. A key whose value is undefined states no condition, so it is dropped here.
 * Goes when the installed mdast-util-to-markdown is 2.2.2 or later: its safe() reads
 * `Boolean(pattern.after)`. The copy installed is 2.1.2, shared with remark-stringify.
 */
function withoutUndefinedKeys(extension) {
  const defined = (pattern) => Object.fromEntries(Object.entries(pattern).filter(([, v]) => v !== undefined));
  return {
    ...extension,
    ...(extension.unsafe && { unsafe: extension.unsafe.map(defined) }),
    ...(extension.extensions && { extensions: extension.extensions.map(withoutUndefinedKeys) }),
  };
}
