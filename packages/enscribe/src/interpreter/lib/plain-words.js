// A caption's plain words (notes/specs/frameable.md, "A caption's plain words"; #569, ruled 2026-12-18, reply 54).
//
// Some places need a caption, a title or a name as plain words: an image's description when its figure has no `alt=`,
// a heading's address and a reference to a heading that is not numbered, the browser's tab. This is the one function
// that makes them; each of those places asks it, and none makes its own.
//
// They are the words of the content, each run of white space one space (a line break is a space); a note left out; a
// reference as the words it prints (none where it is asked before references are resolved, as a heading's address is,
// so a published address never changes); a citation as the words it prints; what a link or emphasis holds; and
// mathematics, and code, as typed (mathematics as its TeX). An error's mark is left out: it is no word of the author's.

const LEFT_OUT = new Set(['note', '__note-marker', '__xref-error', '__cite-error']);
const VALUE_HOLDERS = new Set(['inlineCode', 'inlineMath', 'math', 'code']);
// A block's words are a run of their own: two paragraphs are two runs, a space between them.
const BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'table', 'tableRow', 'tableCell']);
// A list and its items are tags from the gate on (lists.md, "One shape"; #484): each item's words a run of its own.
const BLOCK_TAGS = new Set(['list', 'li']);

/** The text of a citation's formatted HTML: its tags left out, its few character references read. */
const htmlText = (html) => String(html)
  .replace(/<[^>]*>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&');

function wordsOf(node) {
  if (node == null || typeof node !== 'object') return '';
  if (node.type === 'text') return node.value ?? '';
  if (node.type === 'break') return ' ';
  if (node.type === 'enscribeTag') {
    if (LEFT_OUT.has(node.tagname)) return '';
    if (node.tagname === '__xref-marker') return String(node.kwargs?.text ?? '');
    if (node.tagname === '__cite-marker') return htmlText(node.kwargs?.html ?? '');
    // As typed, without the spaces a sign's delimiters hold (`<$ y $>` is `y`): they are no part of its TeX.
    if (typeof node.content === 'string') return node.content.trim();
  }
  // An mdast node that holds its words as a value: inline code or mathematics before the gate makes it a tag. Raw HTML
  // (a comment) is no word of the content.
  if (VALUE_HOLDERS.has(node.type)) return String(node.value ?? '').trim();
  if (node.type === 'html') return '';
  const kids = Array.isArray(node.content) ? node.content : (node.children ?? []);
  const words = kids.map(wordsOf).join('');
  return BLOCKS.has(node.type) || (node.type === 'enscribeTag' && BLOCK_TAGS.has(node.tagname)) ? ` ${words} ` : words;
}

/**
 * The plain words of some content: one line, each run of white space one space, trimmed.
 *
 * @param {object|object[]|null|undefined} nodes - a node, or an array of nodes (mdast or enscribeTag)
 * @returns {string}
 */
export function plainWords(nodes) {
  const list = Array.isArray(nodes) ? nodes : nodes == null ? [] : [nodes];
  return list.map(wordsOf).join('').replace(/\s+/g, ' ').trim();
}
