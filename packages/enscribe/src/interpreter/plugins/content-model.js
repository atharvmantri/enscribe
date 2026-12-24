// The content-model check (#571, #590): step 5.6 of the plugin roster.
//
// A tag whose own vocabulary entry declares a list of the three kinds (`contains: [inline]`,
// `[block]`, `[block, section]`) has its content checked against that list, and a Markdown
// paragraph its children for a heading, which no paragraph may hold. A holder holding a
// kind it may not hold gets one mark in the page and one warning on the stream; what it holds still
// renders, except a heading where no section may stand. The rule, the marks and the wording are
// notes/specs/shape-tokens.md §"What a tag may hold is checked".
//
// Where it runs: after enscribeTableCellParse, so a data table's cells hold nodes, and so after the
// gate, where a list in any spelling became the `<list>` tag holding `<li>` tags (one node type per
// construct; lists.md, "One shape", #484); before numbering. Render pipeline only: the lift path
// (liftToCanonicalMdast) does not run it, so `lift` and `lower` write back what the author wrote.
//
// How: one walk of its own (every tag's content, every Markdown node's children, every parsed table
// cell; counted by the walk budget as `contentModel`) records each holder that holds what it may
// not; the marks are applied after the walk, so the walk never sees a tree it changed. The mark is
// the parser's own error node, `enscribeTagError`, rendered `??tag: <b> — …??` by
// handlers/parser-errors.js and dropped by the JATS exporter like every tag error.

import { phrasing } from 'mdast-util-phrasing';
import { descendCarried } from '../../core/walkers/cell-descent.js';
import { allowedKinds, tagKind } from '../lib/content-model.js';
import { SECTION_TITLE_MAP } from '../lib/section-kinds.js';
import { extractPlainText } from '../lib/ast-helpers.js';
import { isPassThroughHeading } from './normalize-to-canonical.js';

/** The warning's origin, `<source>:<ruleId>`; the mark carries it as `warnedAs` (#512). */
export const CONTENT_MODEL_RULE = 'content-model:not-allowed';

/** What a Markdown paragraph may hold: words, and blocks (a block inside a paragraph is split out
 *  for rendering, #464, and is not this check's), but no heading. */
const PARAGRAPH_HOLDS = new Set(['inline', 'block']);

/**
 * The kind of one thing a holder holds, or null when it has none here (and so is not checked).
 * Markdown's own nodes take Markdown's own answer (mdast-util-phrasing: phrasing content is
 * inline, any other node a block); a tag asks `tagKind`; raw HTML and error nodes have no kind.
 */
function kindOf(node) {
  if (!node || typeof node !== 'object') return null;
  switch (node.type) {
    case 'enscribeTagError':
    case 'enscribeParseError':
    case 'html':
      return null;
    case 'text':
      return node.value.trim() === '' ? null : 'inline';
    case 'enscribeTag':
      return tagKind(node.tagname);
    default:
      // A Markdown heading of depth 4 to 6 is a heading too; the gate says which paragraph is one.
      // LIFESPAN: #481 (see isPassThroughHeading).
      if (isPassThroughHeading(node)) return 'section';
      return phrasing(node) ? 'inline' : 'block';
  }
}

// The words for what a tag holds, singular and plural. For wording only: the kind of each thing is
// decided by kindOf above.
const NOUNS = {
  paragraph: ['a paragraph', 'paragraphs'],
  list: ['a list', 'lists'],
  code: ['a code block', 'code blocks'],
  blockquote: ['a quotation', 'quotations'],
  thematicBreak: ['a rule', 'rules'],
};
function nounOf(node) {
  if (kindOf(node) === 'section') return ['a heading', 'headings'];
  // A list is the `<list>` tag in every spelling from the gate on (#484): still "a list".
  if (node.type === 'enscribeTag' && node.tagname === 'list') return NOUNS.list;
  if (node.type === 'enscribeTag') return [`the tag <${node.tagname}>`, `<${node.tagname}> tags`];
  return NOUNS[node.type] ?? ['a block', 'blocks'];
}

/** "2 paragraphs and a list": the things a holder may not hold, counted, in the order met. */
function describe(things) {
  const counts = new Map();
  for (const t of things) {
    const [one, many] = nounOf(t);
    const c = counts.get(one) ?? { many, n: 0 };
    c.n += 1;
    counts.set(one, c);
  }
  const parts = [...counts].map(([one, { many, n }]) => (n === 1 ? one : `${n} ${many}`));
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/**
 * A heading's title: its words (the section's own content; the title element section nesting made;
 * or, for a heading of depth 4 to 6, the paragraph's children) and the blocks a section that section
 * nesting already filled gives back.
 */
function titleOf(section) {
  if (isPassThroughHeading(section)) return { nodes: section.children ?? [], givenBack: [] };
  const own = Array.isArray(section.content) ? section.content : [];
  const head = own[0];
  const nested = head?.type === 'enscribeTag' && head.tagname === SECTION_TITLE_MAP.get(section.tagname);
  return nested
    ? { nodes: Array.isArray(head.content) ? head.content : [], givenBack: own.slice(1) }
    : { nodes: own, givenBack: [] };
}

/** The words of a title: paragraphs unwrapped with a space between them, and a heading inside the
 *  title replaced by its own words, so no section survives in them. */
function wordsOf(nodes) {
  const out = [];
  for (const n of nodes ?? []) {
    if (kindOf(n) === 'section') out.push(...wordsOf(titleOf(n).nodes));
    else if (n?.type === 'paragraph') {
      if (out.length) out.push({ type: 'text', value: ' ' });
      out.push(...wordsOf(n.children));
    } else out.push(n);
  }
  return out;
}

/** A heading as an ordinary line (#590): a paragraph of its words, keeping the id the author gave it
 *  (so a link still lands; it is no numbered target). */
function lineOf(section, words) {
  const line = { type: 'paragraph', children: words };
  if (section.position) line.position = section.position;
  if (section.id) line.data = { hProperties: { id: section.id } };
  return line;
}

// The headings made words or lines, quoted; a heading with no words is named so.
const quoted = (texts) => {
  const q = texts.map((t) => (t ? `"${t}"` : 'a heading with no words'));
  const joined = q.length === 1 ? q[0] : `${q.slice(0, -1).join(', ')} and ${q.at(-1)}`;
  return joined.charAt(0).toUpperCase() + joined.slice(1);
};

/**
 * The one wording of a flag: what the page mark says and what the warning says, made together.
 * The page words depend only on what the holder holds, never on its form or line breaks, so a
 * document written back (which may re-lay both) shows the same mark. The likely cause goes on the
 * stream: a tag in its pipe form that runs across lines closes at a `>`, and a forgotten `>` is how
 * it comes to hold paragraphs; a long form closes at its own closing tag. `texts` are the words of the
 * headings made lines (among blocks) or words (among words).
 */
function wording(holder, things, allowed, isParagraph, amongWords, texts) {
  const what = describe(things);
  const many = texts.length > 1;
  const worded = texts.filter(Boolean);
  const fate = texts.length === 0 ? ''
    : worded.length === 0
      ? ` ${many ? 'They have' : 'It has'} no words`
      : amongWords
        ? ` ${quoted(texts)} ${many ? 'stay' : 'stays'} as words`
        : ` ${quoted(texts)} ${many ? 'are shown as ordinary lines' : 'is shown as an ordinary line'}`;
  if (isParagraph) {
    return {
      name: `<${things[0].tagname ?? 'section'}>`,
      page: `${many ? `${texts.length} headings` : 'a heading'} inside a paragraph; ${many ? 'their' : 'its'} words stay in the paragraph`,
      stream: `A paragraph may not hold ${what}.${fate} of the paragraph, with no number and no entry in the contents.`,
    };
  }
  const name = `<${holder.tagname}>`;
  if (!allowed.has('block')) {
    const pos = holder.position;
    const ranOn = holder.form === 'short' && !!pos && pos.end.line > pos.start.line;
    const cause = ranOn ? ' A closing > is probably missing: the tag ran on to the next >, where this range ends.' : '';
    return {
      name,
      page: `holds ${what}, which it may not hold`,
      stream: `${name} holds ${what}, which it may not hold: it holds only words.${cause}${fate ? `${fate}.` : ''}`,
    };
  }
  return {
    name,
    page: `may not hold ${what}; ${things.length === 1 ? 'it is shown as a line' : 'they are shown as lines'}`,
    stream: `${name} may not hold ${what}.${fate}, with no number and no entry in the contents.`,
  };
}

/**
 * Mark one holder that holds what it may not. Where it may not hold a section, each section it holds
 * stops being one: among blocks it becomes an ordinary line, among words its words stand in its
 * place. Then the page mark goes at the first thing it may not hold (inside it when that is a
 * paragraph or a line, before it otherwise), and the warning goes on the stream.
 */
function flag({ holder, content, things, allowed, isParagraph }, file) {
  const amongWords = isParagraph || (!allowed.has('block') && content.every((c) => kindOf(c) !== 'block'));
  const firstAt = content.indexOf(things[0]);
  const texts = [];
  if (!allowed.has('section')) {
    for (let i = 0; i < content.length; i++) {
      const c = content[i];
      if (kindOf(c) !== 'section') continue;
      const { nodes, givenBack } = titleOf(c);
      const words = wordsOf(nodes);
      texts.push(extractPlainText(words));
      const made = amongWords ? words : [lineOf(c, words)];
      content.splice(i, 1, ...made, ...givenBack);   // a deeper section given back is met next, in turn
      i += made.length - 1;
    }
  }
  const { name, page, stream } = wording(holder, things, allowed, isParagraph, amongWords, texts);
  const mark = { type: 'enscribeTagError', source: name, error: page, warnedAs: CONTENT_MODEL_RULE };
  const at = content[firstAt];
  if (!amongWords && at?.type === 'paragraph' && Array.isArray(at.children)) at.children.unshift(mark);
  else content.splice(firstAt, 0, mark);
  // Its place, and the tag it is about (ehtml-spelling.md, "Messages"): the rule's own words split as the origin is.
  const [source, ruleId] = CONTENT_MODEL_RULE.split(':');
  file?.message?.(stream, { place: placeOf(holder, things, isParagraph), ancestors: [holder], source, ruleId });
}

/** The first source range in a node or its descendants, or undefined. */
function firstPosition(node) {
  if (!node || typeof node !== 'object') return undefined;
  if (node.position) return node.position;
  for (const c of [...(Array.isArray(node.content) ? node.content : []), ...(node.children ?? [])]) {
    const p = firstPosition(c);
    if (p) return p;
  }
  return undefined;
}

/** Where the warning stands: a tag's own range; for a paragraph, the range of the first thing it may not hold. */
function placeOf(holder, things, isParagraph) {
  if (!isParagraph) return holder.position;
  for (const t of things) {
    const p = firstPosition(t);
    if (p) return p;
  }
  return holder.position ?? undefined;
}

/**
 * The pass.
 *
 * @returns {(tree: import('mdast').Root, file: import('vfile').VFile) => void}
 */
export function enscribeContentModel() {
  return (tree, file) => {
    globalThis.__enscribeWalkTally?.('contentModel');   // walk-budget guard hook (once per walk)
    const found = [];
    const record = (holder, content, allowed, isParagraph) => {
      const things = content.filter((c) => {
        const k = kindOf(c);
        return k !== null && !allowed.has(k);
      });
      if (things.length) found.push({ holder, content, things, allowed, isParagraph });
    };
    const visit = (nodes) => {
      if (!Array.isArray(nodes)) return;
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        if (node.type === 'enscribeTag' && Array.isArray(node.content) && !node.isOpaqueContent) {
          const allowed = allowedKinds(node.tagname);
          if (allowed) record(node, node.content, allowed, false);
          visit(node.content);
        }
        if (Array.isArray(node.children)) {
          if (node.type === 'paragraph') record(node, node.children, PARAGRAPH_HOLDS, true);
          visit(node.children);
        }
        descendCarried(node, visit);   // what a node carries: its parts, a parsed table cell (the shared descent, #170)
      }
    };
    visit(tree.children);
    for (const f of found) flag(f, file);
  };
}
