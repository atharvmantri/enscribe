// The source's parts, as one list (#815; notes/specs/source-constructs.md, "The list the editor gets").
//
// The parse records each part where it reads it: the grammar a tag's parts, micromark Markdown's marks, each on its
// node as `constructs`, placed in the file and moved with the node (core/content-places.js). This walk reads a tree
// the reading stage made (readSource) and gives the parts in the order of the file, each with its construct's name:
// a tag's whole place, its recorded parts, its words by what it holds, Markdown's words by the node that holds them,
// a comment, an error, and a warning for a tag the vocabulary does not know. It reads the source no second time.
//
// The vocabulary decides three things: a positional word's kind (its entry's `kind`: `word` or `address`; a word the
// tag lists as a flag is a flag), whether a tag is known, and which of its arguments is its language (`role:
// language`). The registry of content handlers decides what a tag's words are (core/dsl-registry.js, HANDLER_WORDS),
// a host's format word where its format table changes them (host-accept-sets.js, HOST_FORMAT_WORDS), and a code's
// language where it is Enscribe (wordsOfLanguage, #17). Where they are the author's own writing that a run of its own
// reads (a minipage's box, a `<table md>`'s rows), the walk reads them as that run does, places what it reads in the
// file, and walks it. An example of Enscribe it takes as the page has it (`example`), and places each part in the file.
// It reads nothing else, and names no tag: whether a tag is known, it asks `isKnownTag` (known-tags.js).

import { VOCABULARY } from '@enscribejs/ehtml';
import { getContentHandler, HANDLER_WORDS, wordsOfLanguage } from '../../core/dsl-registry.js';
import { HOST_FORMAT_WORDS } from './host-accept-sets.js';
import { canonicalTagname, isBareFlag, writtenFormatWord, contentAttributesOf, languageOf } from '../plugins/normalize-to-canonical.js';
import { isKnownTag } from './known-tags.js';
import { placeAt, endAt } from '../../core/content-places.js';

/**
 * What a tag's words are, and the run that reads them if they are the author's own writing read by a run of its own:
 * its language's where its language decides it (an example of Enscribe, #17: wordsOfLanguage), its format word's where
 * its host's format table changes it (HOST_FORMAT_WORDS), or its handler's entry (HANDLER_WORDS).
 */
function wordsOf(node) {
  const byLanguage = wordsOfLanguage(languageOf(node));
  const byFormat = HOST_FORMAT_WORDS.get(canonicalTagname(node.tagname))?.get(writtenFormatWord(node));
  return byLanguage ?? byFormat ?? HANDLER_WORDS.get(node.contentHandler ?? getContentHandler(node.tagname));
}

/** Markdown's words, by the node that holds them: the parts between the node's marks, or its children. */
const MARKDOWN_WORDS = {
  heading: 'md-heading', emphasis: 'md-emphasis', strong: 'md-strong', delete: 'md-strikethrough',
  inlineCode: 'md-code', code: 'md-code', inlineMath: 'md-math', math: 'md-math',
};

/**
 * The parts of the source a read tree holds, in the order of the file (offsets in it).
 *
 * @param {import('mdast').Root} tree - what the reading stage made of the source
 * @param {object} [o]
 * @param {(text: string, places: object[], what: 'box'|'rows') => import('mdast').Root} [o.read] - the reading stage, for
 *   what a minipage's box and a `<table md>`'s rows hold: it parses the text as the render parses a box (`box`) or as
 *   the gate parses a table's rows (`rows`), places what it parsed by `places`, and reads it (the order the render's
 *   own box takes); without it, what they hold is words
 * @param {(text: string) => Array<{ kind: string, from: number, to: number }>} [o.example] - the parts of an example of
 *   Enscribe as the page has them (readExampleConstructs), counted in the example; without it, an example is words
 * @param {(node: object) => string|null} [o.fenceLanguage] - a fence's language as the gate reads it (fenceLanguage)
 * @param {boolean} [o.isBook] - the source is read as part of a book: a book part's name is then a tag (#875)
 * @param {(tree: object) => boolean} [o.kindOf] - whether a box's own run read it as part of a book: a box is a
 *   document of its own, read in its own kind, as the page's run of the box reads it (#875)
 * @returns {Array<{ kind: string, from: number, to: number }>}
 */
export function sourceConstructs(tree, { read, example, fenceLanguage, isBook = false, kindOf } = {}) {
  const out = [];
  const add = (kind, from, to) => { if (to > from) out.push({ kind, from, to }); };
  const span = (kind, start, end) => add(kind, start.offset, end.offset);

  const words = (node) => `tag-${wordsOf(node).words}`;

  /** Whether the vocabulary marks a setting of this tag as content (`role: content`), as the reading asks it. */
  const isContent = (node, name) => contentAttributesOf(node.tagname).some(([attribute]) => attribute === name);
  /**
   * A setting that is content (reply 34): its `=` and its quotes keep the setting's look, the words between them (the
   * grammar's `setting-words` part, placed as every part is) are a tag's words; what was read from them is walked with
   * the tag's content.
   */
  function contentSetting(node, part) {
    const words = node.constructs.find((p) => p.kind === 'setting-words' && p.name === part.name);
    if (!words) { span('setting-value', part.start, part.end); return; }
    span('setting-value', part.start, words.start);
    span('tag-words', words.start, words.end);
    span('setting-value', words.end, part.end);
  }

  function positional(node, part) {
    const name = canonicalTagname(node.tagname);
    const entry = VOCABULARY[name];
    // A word the gate makes a flag is one: its own rule, on the tag as written (#219).
    if (isBareFlag(node, node.positional?.[part.n])) return 'flag';
    return entry?.enscribe_attributes?.positional?.[part.n]?.kind === 'address' ? 'address' : 'format-word';
  }

  /** What the author wrote in a tag whose words a run of its own reads (a box, a `<table md>`), read, placed, walked. */
  function inside(node) {
    readAndWalk(node.content, node.contentPlaces, wordsOf(node).run);
  }

  /**
   * Text the author wrote that a run of its own reads: read by that run, placed by `places`, walked. An example of
   * Enscribe: its parts as the page has them, each placed in the file by `places`.
   */
  function readAndWalk(text, places, run) {
    if (!run || typeof text !== 'string' || !places) return;
    if (run === 'example') {
      for (const part of example?.(text) ?? []) span(part.kind, placeAt(places, part.from), endAt(places, part.to));
      return;
    }
    if (!read) return;
    const tree = read(text, places, run);
    // A box is read in its own kind; a table's rows in the kind of the document around them, as the gate reads them.
    const around = isBook;
    if (run === 'box' && kindOf) isBook = kindOf(tree);
    for (const child of tree.children ?? []) walk(child);
    isBook = around;
  }

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    const { position } = node;
    if (node.type === 'enscribeTagError' || node.type === 'enscribeParseError') {
      // An error is its place (an unclosed tag's opening, which the recovery leaves), or the narrower error part the
      // parser recorded (a shortcut's `^{` with no closing brace).
      const errors = (node.constructs ?? []).filter((part) => part.kind === 'error');
      if (errors.length) for (const part of errors) span('error', part.start, part.end);
      else if (position) span('error', position.start, position.end);
      // Markdown's marks recorded on it while it was open (a quotation's `>` on its later lines) stay marks.
      for (const part of node.constructs ?? []) if (part.kind === 'md-mark') span('md-mark', part.start, part.end);
    } else if (node.type === 'enscribeTag') {
      if (position) span('tag', position.start, position.end);
      for (const part of node.constructs ?? []) {
        if (part.kind === 'setting-words') continue;
        if (part.kind === 'setting-value' && isContent(node, part.name)) { contentSetting(node, part); continue; }
        const kind = part.kind === 'words' ? words(node) : part.kind === 'positional' ? positional(node, part) : part.kind;
        span(kind, part.start, part.end);
        if (part.kind === 'tag-name' && !isKnownTag(node.tagname, { isBook }) && !node.constructs.some((p) => p.kind === 'sign')) {
          span('warning', part.start, part.end);
        }
      }
      inside(node);
    } else {
      for (const part of node.constructs ?? []) span(part.kind, part.start, part.end);
      const kind = MARKDOWN_WORDS[node.type];
      // A fence's language, as the gate reads its first line: an example of Enscribe in it is taken as in a box.
      const byLanguage = node.type === 'code' && fenceLanguage ? wordsOfLanguage(fenceLanguage(node)) : null;
      if (byLanguage) readAndWalk(node.value, node.contentPlaces, byLanguage.run);
      else if (kind && position) markdownWords(node, kind);
      if (node.type === 'html' && position) span(/^<!--/.test(node.value ?? '') ? 'comment' : 'raw-html', position.start, position.end);
    }
    for (const child of node.children ?? []) walk(child);
    if (Array.isArray(node.content)) for (const child of node.content) walk(child);
    // What a tag whose body is kept as written carries beside it: a caption read from its setting, a table's <caption>;
    // and a second caption the reading set aside, which the page does not show but the source holds.
    if (Array.isArray(node.parts)) for (const child of node.parts) walk(child);
    if (Array.isArray(node.setAside)) for (const child of node.setAside) walk(child);
  }

  /**
   * Markdown's words: from its first child to its last, or between its first and last mark. A fence's code is its body
   * (below). A `$$` with no closer yet has one mark, and its mathematics runs to the node's end, the end of what holds it.
   */
  function markdownWords(node, kind) {
    const { position } = node;
    const marks = (node.constructs ?? []).filter((p) => p.kind === 'md-mark').sort((a, b) => a.start.offset - b.start.offset);
    // A fence's code is its body (#881): from where its first line after the opening fence begins, which the parse
    // records (`contentPlaces`), to where its closing fence begins, or to its end when it has none yet. The word after
    // the opening fence names the code's language and is no code; the body's line endings and blank lines are, so the
    // editor's help that closes a tag stays out of all of it. A fence with no line after its opening has no code.
    if (node.type === 'code') {
      if (Array.isArray(node.contentPlaces) && node.contentPlaces.length && position) {
        span(kind, placeAt(node.contentPlaces, 0), marks.length >= 2 ? marks[marks.length - 1].start : position.end);
      }
      return;
    }
    const kids = (node.children ?? []).filter((c) => c.position);
    if (kids.length) span(kind, kids[0].position.start, kids[kids.length - 1].position.end);
    else if (marks.length >= 2) span(kind, marks[0].end, marks[marks.length - 1].start);
    else if (marks.length === 1 && node.type === 'math') span(kind, marks[0].end, node.position.end);
  }

  walk(tree);
  return out.sort((a, b) => a.from - b.from || b.to - a.to);
}
