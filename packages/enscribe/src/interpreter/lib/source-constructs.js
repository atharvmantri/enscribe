// The source's parts, as one list (#815; notes/specs/source-constructs.md, "The list the editor gets").
//
// The parse records each part where it reads it: the grammar a tag's parts, micromark Markdown's marks, each on its
// node as `constructs`, placed in the file and moved with the node (core/content-places.js). This walk reads a tree
// the reading stage made (readSource) and gives the parts in the order of the file, each with its construct's name:
// a tag's whole place, its recorded parts, its words by what it holds, Markdown's words by the node that holds them,
// a comment, an error, and a warning for a tag the vocabulary does not know. It reads the source no second time.
//
// The vocabulary decides two things: a positional word's kind (its entry's `kind`: `word` or `address`; a word the
// tag lists as a flag is a flag), and whether a tag is known. A minipage's box and a `<table md>`'s rows hold the
// author's own Enscribe and Markdown: the walk reads them as the reading reads a tag's words, places what it reads in
// the file, and walks it. It reads nothing else.

import { VOCABULARY } from '@enscribejs/ehtml';
import { getContentHandler } from '../../core/dsl-registry.js';
import { canonicalTagname, isKnownBoolean } from '../plugins/normalize-to-canonical.js';
import { LIST_TAGNAME } from '../plugins/list-structuring.js';

/** A tag's words, by what its content handler reads them as. A handler not named here holds another language. */
const WORDS = {
  default: 'tag-words',
  code: 'tag-code', 'code-block': 'tag-code',
  math: 'tag-math', 'math-display': 'tag-math',
  csv: 'tag-data', tsv: 'tag-data', table: 'tag-data', library: 'tag-data', dataset: 'tag-data',
};

/**
 * What a tag holds when its words are the author's own Enscribe and Markdown, read as a document's are: a minipage's
 * box, a `<table md>`'s rows. Their words are words, and the walk reads them.
 */
function writingIn(node) {
  if (node.tagname === 'minipage') return 'box';
  if (node.tagname === 'table' && node.positional?.[0] === 'md') return 'rows';
  return null;
}

/** Whether a tag is known: the vocabulary has the name the gate gives it, or it is the list the list step reads. */
function known(tagname) {
  const name = canonicalTagname(tagname);
  return !!VOCABULARY[name] || name === LIST_TAGNAME;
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
 * @returns {Array<{ kind: string, from: number, to: number }>}
 */
export function sourceConstructs(tree, { read } = {}) {
  const out = [];
  const add = (kind, from, to) => { if (to > from) out.push({ kind, from, to }); };
  const span = (kind, start, end) => add(kind, start.offset, end.offset);

  function words(node) {
    if (writingIn(node)) return 'tag-words';
    const handler = node.contentHandler ?? getContentHandler(node.tagname);
    return WORDS[handler] ?? 'tag-language';
  }

  function positional(node, part) {
    const name = canonicalTagname(node.tagname);
    const entry = VOCABULARY[name];
    const word = node.positional?.[part.n];
    // A word the tag lists as a flag is one, by the gate's own rule (its bare flags, #219).
    if (typeof word === 'string' && isKnownBoolean(name, word)) return 'flag';
    return entry?.enscribe_attributes?.positional?.[part.n]?.kind === 'address' ? 'address' : 'format-word';
  }

  /** What a box or a `<table md>` holds, read and placed in the file, then walked. */
  function inside(node) {
    const what = writingIn(node);
    if (!read || !what || typeof node.content !== 'string' || !node.contentPlaces) return;
    const tree = read(node.content, node.contentPlaces, what);
    for (const child of tree.children ?? []) walk(child);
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
        const kind = part.kind === 'words' ? words(node) : part.kind === 'positional' ? positional(node, part) : part.kind;
        span(kind, part.start, part.end);
        if (part.kind === 'tag-name' && !known(node.tagname) && !node.constructs.some((p) => p.kind === 'sign')) {
          span('warning', part.start, part.end);
        }
      }
      inside(node);
    } else {
      for (const part of node.constructs ?? []) span(part.kind, part.start, part.end);
      const kind = MARKDOWN_WORDS[node.type];
      if (kind && position) markdownWords(node, kind);
      if (node.type === 'html' && position) span(/^<!--/.test(node.value ?? '') ? 'comment' : 'raw-html', position.start, position.end);
    }
    for (const child of node.children ?? []) walk(child);
    if (Array.isArray(node.content)) for (const child of node.content) walk(child);
  }

  /**
   * Markdown's words: from its first child to its last, or between its first and last mark. A fence or a `$$` with no
   * closer yet has one mark, and its code or mathematics runs to the node's end, the end of what holds it.
   */
  function markdownWords(node, kind) {
    const marks = (node.constructs ?? []).filter((p) => p.kind === 'md-mark').sort((a, b) => a.start.offset - b.start.offset);
    const kids = (node.children ?? []).filter((c) => c.position);
    if (kids.length) span(kind, kids[0].position.start, kids[kids.length - 1].position.end);
    else if (marks.length >= 2) span(kind, marks[0].end, marks[marks.length - 1].start);
    else if (marks.length === 1 && (node.type === 'code' || node.type === 'math')) span(kind, marks[0].end, node.position.end);
  }

  walk(tree);
  return out.sort((a, b) => a.from - b.from || b.to - a.to);
}
