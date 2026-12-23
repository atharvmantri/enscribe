// The reader of HTML documents (notes/specs/ehtml-spelling.md, "Reading a document written in HTML").
//
// It turns the elements inside a document's root (`<emd-article>`, `<emd-book>`) into the tree the shorthand's reader
// makes from the same document, so that every step after the reading is the same for both forms: the rendering stage
// runs on what it gives (buildRenderingPipeline). It decides nothing of its own. What a tag is, which attribute is
// which kind of setting, which tags hold one paragraph, which sit in a line of text and which keep their words as
// another language: each is asked of the vocabulary and of the engine's content rules, the same rules the shorthand's
// reading asks. No tag's HTML name is written here; the names are the vocabulary's `html_name` fields.
//
// It numbers each element and each piece of text it reads, in the order of the file, and gives each tree node it makes
// from one that number (`data.emdFrom`; core/emd-from.js). `nodes[n]` is the element or text numbered n, so that the
// library can find, for any HTML of the page, the element it came from.
//
// In the command line the elements come from hast-util-from-html, which gives each its line in the file: the reader
// copies it into each node's `position`, so every message names the line. In a browser they come from the page, which
// has no lines; a message there names its tree node, and the library finds the element.

import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import { find, html as htmlSchema } from 'property-information';
import { VOCABULARY } from '@enscribejs/ehtml';
import { makeTag, makeOpaqueTag } from '../core/tag.js';
import { getContentHandler } from '../core/dsl-registry.js';
import { FLOW_TAGNAMES, INLINE_TAGNAMES, CONTENT_ATTRIBUTES } from '../interpreter/lib/content-model.js';
import { TITLE_TAGNAME_MAP } from '../interpreter/lib/section-kinds.js';
import { parseCiteInterior } from '../interpreter/lib/cite-items.js';
import { ejectsFromParagraph } from '../interpreter/lib/split-block-paragraphs.js';

// Rule 3 (ehtml-spelling.md, "Names"): a tag Enscribe acts on is written with this prefix.
const OWN = 'emd-';

// HTML's own structures that the vocabulary's tags hold (ehtml-spelling.md, "HTML's structures inside Enscribe's
// tags"): a list, and a table's rows. They are HTML's names, not the vocabulary's; the strict mode allows them.
const HTML_STRUCTURES = new Set(['ul', 'ol', 'li', 'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td']);

/**
 * Every HTML name of the vocabulary: the tag it names, and the settings a book part's kind gives it
 * (`<emd-chapter>` is a book part with `type="chapter"`: the entry's `expands_to`).
 */
const NAMES = (() => {
  const names = new Map();
  for (const [key, entry] of Object.entries(VOCABULARY)) {
    if (entry._sourceFile !== `${key}.md`) continue;   // a shorthand alias has no name of its own
    if (entry.html_name) names.set(entry.html_name, { key, kwargs: {} });
    for (const e of entry.shorthand_expansions ?? []) {
      const m = e.html_name ? /^(\S+) (\S+)="([^"]*)"$/.exec(e.expands_to ?? '') : null;
      if (m) names.set(e.html_name, { key: m[1], kwargs: { [m[2]]: m[3] } });
    }
  }
  return names;
})();

/**
 * The vocabulary's name for an element Enscribe acts on (rule 3: an `emd-` name the vocabulary holds, a book part's
 * kinds included), or undefined for HTML's own elements and for names the vocabulary does not hold.
 *
 * @param {object} el - a hast element
 * @returns {string|undefined}
 */
export function enscribeKeyOf(el) {
  return el?.type === 'element' && el.tagName.startsWith(OWN) ? NAMES.get(el.tagName)?.key : undefined;
}

// The classes a document can be, which a root names (`<meta type=…>` in the shorthand), and the one a document is
// when it says none.
const META_TYPE = VOCABULARY.meta.enscribe_attributes.kwargs.type;
const CLASSES = new Set(META_TYPE.values);

/**
 * Read an HTML file's text: its elements, with their lines, read into the shorthand's tree.
 *
 * @param {string} text - the file
 * @param {{ file?: import('vfile').VFile }} [options] - the run's file, which the messages go on
 * @returns {{ tree: import('mdast').Root, nodes: object[] }}
 */
export function readHtmlDocument(text, options = {}) {
  return readElements(fromHtml(text), options);
}

/**
 * Read the elements inside a document's root into the shorthand's tree.
 *
 * @param {import('hast').Root|import('hast').Element} hast - the page, or the part of it that holds the root
 * @param {{ file?: import('vfile').VFile }} [options] - the run's file, which the messages go on
 * @returns {{ tree: import('mdast').Root, nodes: object[] }} the tree, and the numbered elements and texts
 */
export function readElements(hast, { file } = {}) {
  const root = findRoot(hast);
  const nodes = [];
  if (!root) {
    say({ file }, 'This page has no document: Enscribe reads what stands inside <emd-article> or <emd-book>.', null, hast, 'no-root');
    return { tree: { type: 'root', children: [] }, nodes };
  }
  const number = new Map();
  const count = (node) => {
    if (isLeftOut(node)) return;
    if (node.type === 'element' || node.type === 'text') { number.set(node, nodes.length); nodes.push(node); }
    for (const child of node.children ?? []) count(child);
  };
  count(root);
  const reader = { file, nodes, number, strict: Object.hasOwn(root.properties ?? {}, 'strict') };

  const children = readBlocks(root.children, reader);
  // The root's name gives the document's class, which the shorthand writes on its <meta>.
  const docClass = NAMES.get(root.tagName).key;
  const meta = children.find((n) => n.type === 'enscribeTag' && n.tagname === 'meta');
  if (meta) meta.kwargs = { type: docClass, ...omit(meta.kwargs, 'type') };
  else if (docClass !== META_TYPE.default) children.unshift(makeTag('meta', null, { kwargs: { type: docClass } }));

  const tree = { type: 'root', children, data: { emdFrom: 0 } };
  if (root.position) tree.position = root.position;
  return { tree, nodes };
}

// ─── What is read ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The document's root: the outermost element whose name is the vocabulary's name for a class of document. */
function findRoot(node) {
  if (node.type === 'element' && CLASSES.has(NAMES.get(node.tagName)?.key)) return node;
  for (const child of node.children ?? []) {
    const found = findRoot(child);
    if (found) return found;
  }
  return null;
}

/** What the reader leaves out: a comment, and the parts Enscribe adds to a built file (written compartments, marked children). */
function isLeftOut(node) {
  if (node.type === 'comment' || node.type === 'doctype') return true;
  if (node.type !== 'element') return false;
  return node.tagName === 'template' || Object.hasOwn(node.properties ?? {}, 'dataEmdAdded');
}

// ─── Blocks and words ─────────────────────────────────────────────────────────────────────────────────────────────

/** Children in a place that holds blocks: words written directly between blocks become one paragraph each run. */
function readBlocks(kids, reader) {
  const out = [];
  let run = [];
  const close = () => {
    const words = trimEdges(run);
    if (words.length) out.push({ type: 'paragraph', children: words });
    run = [];
  };
  for (const kid of kids ?? []) {
    if (isLeftOut(kid)) continue;
    if (kid.type === 'text') run.push(readText(kid, reader));
    else if (kid.type === 'element' && sitsInLine(kid)) run.push(...readElement(kid, reader));
    else if (kid.type === 'element') { close(); out.push(...readElement(kid, reader)); }
  }
  close();
  return out;
}

/** Children in a line of text: words and the tags that sit in a line, as they stand. */
function readWords(kids, reader) {
  const out = [];
  for (const kid of kids ?? []) {
    if (isLeftOut(kid)) continue;
    if (kid.type === 'text') out.push(readText(kid, reader));
    else if (kid.type === 'element') out.push(...readElement(kid, reader));
  }
  return out;
}

/** Whether an element sits in a line of text: a tag the vocabulary says does, or HTML a paragraph can hold. */
function sitsInLine(el) {
  const named = NAMES.get(el.tagName);
  if (named) return INLINE_TAGNAMES.has(named.key);
  return !ejectsFromParagraph(el);
}

/** Whether every child is words or a tag that sits in a line (so a flow tag's children are one paragraph). */
const holdsOnlyWords = (el) => (el.children ?? []).every((kid) => isLeftOut(kid) || kid.type === 'text' || (kid.type === 'element' && sitsInLine(kid)));

/**
 * A piece of text, in words. HTML shows a line break and the spaces round it as one space; the reader keeps the line
 * break and drops the spaces and tabs that indent the next line or end the line before it, as the shorthand's reader
 * does (ehtml-spelling.md, "Spaces in words").
 */
function readText(text, reader) {
  return made({ type: 'text', value: text.value.replace(/[ \t]*\n[ \t]*/g, '\n') }, text, reader);
}

/** Words without the spaces at their two ends, as a tag's content and a paragraph hold them. */
function trimEdges(nodes) {
  const out = [...nodes];
  if (out[0]?.type === 'text') out[0] = { ...out[0], value: out[0].value.replace(/^\s+/, '') };
  const last = out.length - 1;
  if (out[last]?.type === 'text') out[last] = { ...out[last], value: out[last].value.replace(/\s+$/, '') };
  return out.filter((n) => !(n.type === 'text' && n.value === ''));
}

/** The text of an element's children, exactly: mathematics, code, data. */
function textOf(kids) {
  return (kids ?? []).map((kid) => (isLeftOut(kid) ? '' : kid.type === 'text' ? kid.value : textOf(kid.children))).join('');
}

// ─── Elements ─────────────────────────────────────────────────────────────────────────────────────────────────────

function readElement(el, reader) {
  const named = NAMES.get(el.tagName);
  if (!named) return [htmlElement(el, reader)];
  const { key } = named;
  // A paragraph is the tree's own paragraph, as the shorthand's are.
  if (key === 'p') return [made({ type: 'paragraph', children: trimEdges(readWords(el.children, reader)) }, el, reader)];
  // A section or a book part: its title, then its body after it, as the shorthand's short form writes it.
  if (TITLE_TAGNAME_MAP.has(key)) return readOutline(el, named, reader);
  const settings = settingsOf(el, named, reader);
  const handler = getContentHandler(key);
  if (handler !== 'default') return [readKept(el, key, settings, handler, reader)];

  const entry = VOCABULARY[key];
  const tag = makeTag(key, null, settings);
  tag.form = 'long';
  if (entry.html_words === 'arguments') {
    // A citation's words are its items, read by the citation item grammar, as the shorthand reads them after the tag's name.
    const words = textOf(el.children).trim();
    tag.rawArgs = ` ${words}`;
    const read = parseCiteInterior(words);
    tag.atRefs = read.kind === 'items' ? read.items.map((item) => item.key) : read.keys;
    return [made(tag, el, reader)];
  }
  if (entry.html_key !== undefined && settings.kwargs[entry.html_key] !== undefined) {
    // A reference's key: the setting its file names (`html_key`), the shorthand's `@key`.
    tag.atRefs = [settings.kwargs[entry.html_key]];
    tag.kwargs = omit(settings.kwargs, entry.html_key);
  }
  tag.content = readContent(el, key, reader);
  return [made(tag, el, reader)];
}

/** A tag's content: nothing when it holds nothing; one paragraph for a flow tag holding only words; else as written. */
function readContent(el, key, reader) {
  const kids = (el.children ?? []).filter((kid) => !isLeftOut(kid));
  if (kids.length === 0) return null;
  if (FLOW_TAGNAMES.has(key)) {
    if (!holdsOnlyWords(el)) return readBlocks(kids, reader);
    const words = trimEdges(readWords(kids, reader));
    return words.length ? [{ type: 'paragraph', children: words }] : [];
  }
  return holdsOnlyWords(el) ? trimEdges(readWords(kids, reader)) : readBlocks(kids, reader);
}

/** A section or a book part: its title as its content, and its body after it, at its parent's level. */
function readOutline(el, named, reader) {
  const kids = (el.children ?? []).filter((kid) => !isLeftOut(kid));
  const title = kids.find((kid) => kid.type === 'element' && NAMES.get(kid.tagName)?.key === 'title');
  const tag = made(makeTag(named.key, title ? trimEdges(readWords(title.children, reader)) : [], settingsOf(el, named, reader)), el, reader);
  if (title) tag.data = { ...tag.data, emdTitleFrom: reader.number.get(title) };
  return [tag, ...readBlocks(kids.filter((kid) => kid !== title), reader)];
}

/**
 * A tag whose words are another language (mathematics, code, data, rows): its text, kept exactly. The children that
 * are its content attributes (a table's caption and title, `CONTENT_ATTRIBUTES`) come first, and ride as its parts,
 * as the shorthand holds them; rows written in HTML become the rows' text, one row to a line.
 */
function readKept(el, key, settings, handler, reader) {
  const kids = (el.children ?? []).filter((kid) => !isLeftOut(kid));
  const partNames = new Set((CONTENT_ATTRIBUTES.get(key) ?? []).map(([, child]) => child));
  const parts = [];
  let at = 0;
  for (; at < kids.length; at++) {
    const kid = kids[at];
    if (kid.type === 'text' && kid.value.trim() === '') continue;
    const part = kid.type === 'element' ? NAMES.get(kid.tagName) : null;
    if (!part || !partNames.has(part.key) || parts.some((p) => p.tagname === part.key)) break;
    parts.push(...readElement(kid, reader));
  }
  const body = parts.length ? kids.slice(at) : kids;
  const rows = body.find((kid) => kid.type === 'element' && kid.tagName === 'table');
  const tag = made(makeOpaqueTag(key, rows ? rowsText(rows) : textOf(body), { ...settings, contentHandler: handler }), el, reader);
  tag.form = 'long';
  if (parts.length) tag.parts = parts;
  if (rows) tag.data = { ...tag.data, emdBodyFrom: reader.number.get(rows) };
  return tag;
}

/** The rows of an author's `<table>`, as the shorthand holds them: a row to a line; a body's rows bare, a head's in its tag. */
function rowsText(table) {
  const lines = [];
  const row = (tr) => toHtml({ ...tr, children: (tr.children ?? []).filter((c) => c.type === 'element') });
  for (const kid of table.children ?? []) {
    if (kid.type !== 'element') continue;
    if (kid.tagName === 'tr') lines.push(row(kid));
    else if (kid.tagName === 'tbody') lines.push(...(kid.children ?? []).filter((c) => c.type === 'element' && c.tagName === 'tr').map(row));
    else lines.push(toHtml({ ...kid, children: (kid.children ?? []).filter((c) => c.type === 'element').map((tr) => ({ ...tr, children: (tr.children ?? []).filter((c) => c.type === 'element') })) }));
  }
  return `\n${lines.join('\n')}\n`;
}

/**
 * An element outside the vocabulary. In a loose document it stays as written: an HTML element node, which the page
 * writes as the same element around what Enscribe made of its children (ehtml-spelling.md, "Strict and loose"). An
 * `emd-` name the vocabulary does not hold is flagged in either mode; any other is flagged in a strict document.
 */
function htmlElement(el, reader) {
  const node = made({
    type: 'enscribeHtmlElement',
    tagName: el.tagName,
    properties: { ...el.properties },
    children: ejectsFromParagraph(el) ? readBlocks(el.children, reader) : readWords(el.children, reader),
  }, el, reader);
  if (el.tagName.startsWith(OWN)) {
    say(reader, `<${el.tagName}> is not a tag of Enscribe's: its words are shown as they stand.`, node, el, 'unknown-tag');
  } else if (reader.strict && !HTML_STRUCTURES.has(el.tagName)) {
    say(reader, `<${el.tagName}> is not in Enscribe's vocabulary, and this document is strict: write it with a tag of the vocabulary, or take the strict flag off the root.`, node, el, 'not-in-vocabulary');
  }
  return node;
}

// ─── Settings ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * An element's attributes as the shorthand's settings (ehtml-spelling.md, "What a tag carries"): its id, its classes,
 * its flags (an attribute the entry names as a boolean: present is on, `="false"` is off), its bare words (an
 * attribute the entry names as a positional word) and its settings (every other attribute).
 */
function settingsOf(el, named, reader) {
  const attrs = VOCABULARY[named.key].enscribe_attributes ?? {};
  const words = (attrs.positional ?? []).map((p) => p.name);
  const flags = attrs.booleans ?? {};
  const out = { id: null, classes: [], kwargs: { ...named.kwargs }, booleans: {}, positional: [] };
  for (const [property, value] of Object.entries(el.properties ?? {})) {
    const name = find(htmlSchema, property).attribute;
    const text = Array.isArray(value) ? value.join(' ') : value === true ? '' : String(value);
    if (name === 'id') out.id = text;
    else if (name === 'class') out.classes = text.split(/\s+/).filter(Boolean);
    else if (Object.hasOwn(flags, name)) out.booleans[name] = text !== 'false';
    else if (words.includes(name)) out.positional[words.indexOf(name)] = text;
    else out.kwargs[name] = text;
  }
  return out;
}

// ─── The link, places and messages ────────────────────────────────────────────────────────────────────────────────

/** A tree node made from `from`: it carries `from`'s number, and, in the command line, its place in the file. */
function made(node, from, reader) {
  node.data = { ...node.data, emdFrom: reader.number.get(from) };
  if (from.position) node.position = from.position;
  return node;
}

/** A message on the run's file, naming the tree node it is about and its place in the file. */
function say(reader, reason, node, from, rule) {
  reader.file?.message(reason, { place: from?.position, ancestors: node ? [node] : undefined, ruleId: rule, source: 'ehtml' });
}

const omit = (object, name) => Object.fromEntries(Object.entries(object ?? {}).filter(([k]) => k !== name));
