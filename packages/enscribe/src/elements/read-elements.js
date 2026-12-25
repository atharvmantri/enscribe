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
import { TITLE_TAGNAME_MAP, SECTION_DEPTH_MAP, SECTION_TAGNAMES } from '../interpreter/lib/section-kinds.js';
import { parseCiteInterior } from '../interpreter/lib/cite-items.js';
import { ejectsFromParagraph } from '../interpreter/lib/split-block-paragraphs.js';
import { keepsWhole } from './keeps-whole.js';
import { APPARATUS_TAGS } from '../interpreter/lib/apparatus-allowlists.js';
import { BACK_MATTER_TAGS, listStandsInBody } from '../interpreter/lib/back-matter.js';
import { shorthandExpandsIn } from '../interpreter/plugins/normalize-to-canonical.js';

// Rule 3 (ehtml-spelling.md, "Names"): a tag Enscribe acts on is written with this prefix.
const OWN = 'emd-';

// HTML's own structures that the vocabulary's tags hold (ehtml-spelling.md, "HTML's structures inside Enscribe's
// tags"), as the strict mode allows them outside a tag: a list, where words stand. A table's rows stand inside
// `<emd-table>`, whose body the reader keeps as text, so they never reach the reader as elements of their own.
const LIST_STRUCTURES = new Set(['ul', 'ol', 'li']);

// HTML's own elements whose spaces HTML keeps (the parser and the stylesheet both): inside them the reader keeps
// every space, as the browser shows it.
const KEEPS_SPACES = new Set(['pre', 'textarea']);

// HTML's spaces (ASCII whitespace), the ones its layout and CommonMark both fold: a no-break space is a character.
const SPACES = '[ \\t\\n\\f\\r]';
const isBlankText = (node) => node.type === 'text' && new RegExp(`^${SPACES}*$`).test(node.value);

/**
 * Every HTML name of the vocabulary: the tag it names, and the settings a book part's kind gives it
 * (`<emd-chapter>` is a book part with `type="chapter"`: the entry's `expands_to`).
 */
const NAMES = (() => {
  const names = new Map();
  for (const [key, entry] of Object.entries(VOCABULARY)) {
    if (entry._sourceFile !== `${key}.md`) continue;   // a shorthand alias has no name of its own
    // LIFESPAN: until a list written in HTML is read as the shorthand's list (#886, item 2), it stays HTML's own <ul>
    // or <ol>, with its <li>s, as before `list.md` and `li.md` were written. The lists' third branch reads them into
    // the one shape the gate makes (#484), and this line goes.
    if (key === 'list' || key === 'li') continue;
    if (entry.html_name) names.set(entry.html_name, { key, kwargs: {} });
    // A name that keeps the element's content whole (packages/ehtml/SPEC.md, `html_name_whole`): the element under
    // another name, written only where HTML's own name would be cut short.
    if (entry.html_name_whole) names.set(entry.html_name_whole, { key, kwargs: {}, whole: true });
    for (const e of entry.shorthand_expansions ?? []) {
      const m = e.html_name ? /^(\S+) (\S+)="([^"]*)"$/.exec(e.expands_to ?? '') : null;
      if (m) names.set(e.html_name, { key: m[1], kwargs: { [m[2]]: m[3] }, shorthand: e.shorthand });
    }
  }
  return names;
})();

/**
 * Whether a name is an element's whole name (`html_name_whole`): the element under another name, to which Enscribe
 * adds nothing, so it has no compartment (packages/ehtml/SPEC.md).
 *
 * @param {string} name - an element's HTML name
 * @returns {boolean}
 */
export const isWholeName = (name) => NAMES.get(name)?.whole === true;

/**
 * The vocabulary's name for an element Enscribe acts on (rule 3: an `emd-` name the vocabulary holds, a book part's
 * kinds included), or undefined for HTML's own elements and for names the vocabulary does not hold.
 *
 * @param {object} el - a hast element
 * @returns {string|undefined}
 */
export function enscribeKeyOf(el) {
  return el?.type === 'element' && el.tagName.startsWith(OWN) && !isWholeName(el.tagName) ? NAMES.get(el.tagName)?.key : undefined;
}

// The classes a document can be (`<meta type=…>` in the shorthand), and the one a document is when it says none. A
// root names a class that stands on its own: one whose tag has a name and needs no context (an article, a book; not
// a book part, which stands in a book).
const META_TYPE = VOCABULARY.meta.enscribe_attributes.kwargs.type;
const ROOTS = new Set(META_TYPE.values.filter((key) => VOCABULARY[key]?.html_name && !VOCABULARY[key]['requires-context']));

/** The HTML names of the tags Enscribe acts on (rule 3), a book part's kinds included: the one list of them. */
export function enscribeNames() {
  return new Set([...NAMES.keys()].filter((name) => name.startsWith(OWN) && !isWholeName(name)));
}

/** The HTML names of a document's roots (`<emd-article>`, `<emd-book>`), from the vocabulary. */
export function rootNames() {
  return [...ROOTS].map((key) => VOCABULARY[key].html_name);
}

/**
 * Read an HTML file's text: its elements, with their lines, read into the shorthand's tree.
 *
 * @param {string} text - the file
 * @param {{ file?: import('vfile').VFile }} [options] - the run's file, which the messages go on
 * @returns {{ tree: import('mdast').Root, nodes: object[], hast: import('hast').Root }} the tree, the numbered elements
 *   and texts, and the file as HTML, which the numbered nodes are part of (a built file is written from it)
 */
export function readHtmlDocument(text, options = {}) {
  // `verbose` keeps the parser's record of each element's closing tag, which says where it closed one for the author.
  const hast = fromHtml(text, { verbose: true });
  return { ...readElements(hast, options), hast };
}

/**
 * Read the elements inside a document's root into the shorthand's tree.
 *
 * @param {import('hast').Root|import('hast').Element} hast - the page, or the part of it that holds the root
 * @param {{ file?: import('vfile').VFile }} [options] - the run's file, which the messages go on
 * @returns {{ tree: import('mdast').Root, nodes: object[] }} the tree, and the numbered elements and texts
 */
export function readElements(hast, { file } = {}) {
  // A page with no root tag is one loose article, whose root is its <body> (ehtml-spelling.md, "A document"); a page
  // with no <body> either (a frameset) is read whole.
  const root = findRoot(hast) ?? findBody(hast) ?? hast;
  const nodes = [];
  const number = new Map();
  // The elements a built file can give a slot attribute: each child of an Enscribe tag (ehtml-spelling.md, "A built
  // file names the same slots"). Only theirs is dropped; a slot attribute elsewhere is the author's.
  const placed = new Set();
  const parentOf = new Map();
  const count = (node, parent) => {
    if (isLeftOut(node)) return;
    if (node.type === 'element' || node.type === 'text') { number.set(node, nodes.length); nodes.push(node); }
    if (node.type === 'element' && enscribeKeyOf(parent)) placed.add(node);
    if (node.type === 'element') parentOf.set(node, parent);
    for (const child of node.children ?? []) count(child, node);
  };
  count(root, null);
  // The strict flag is a flag like any other: present is on, `="false"` is off. A page whose root is its <body> has no
  // root tag to carry it, so it is loose.
  const ownRoot = NAMES.has(root.tagName);
  const strict = ownRoot && Object.hasOwn(root.properties ?? {}, 'strict') && String(root.properties.strict) !== 'false';
  // The root's name gives the document's class, which the shorthand writes on its <meta>; a <body> is an article's.
  const docClass = ownRoot ? NAMES.get(root.tagName).key : META_TYPE.default;
  const reader = { file, nodes, number, placed, strict, docClass, forbidden: 0, keepSpaces: 0 };
  sayClosedByTheParser(nodes, parentOf, reader);

  const children = readBlocks(root.children, reader);
  const meta = children.find((n) => n.type === 'enscribeTag' && n.tagname === 'meta');
  if (meta) meta.kwargs = { type: docClass, ...omit(meta.kwargs, 'type') };
  else if (docClass !== META_TYPE.default) children.unshift(makeTag('meta', null, { kwargs: { type: docClass } }));

  const tree = { type: 'root', children, data: { emdFrom: 0 } };
  if (root.position) tree.position = root.position;
  return { tree, nodes };
}

// ─── What is read ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A page's <body>, which is the root of a page that holds no root tag. */
function findBody(node) {
  if (node.type === 'element' && node.tagName === 'body') return node;
  for (const child of node.children ?? []) {
    const found = findBody(child);
    if (found) return found;
  }
  return null;
}

/** The document's root: the outermost element whose name is the vocabulary's name for a class of document. */
function findRoot(node) {
  if (node.type === 'element' && ROOTS.has(NAMES.get(node.tagName)?.key)) return node;
  for (const child of node.children ?? []) {
    const found = findRoot(child);
    if (found) return found;
  }
  return null;
}

/**
 * What the reader leaves out: a comment; every <template>, a built file's written compartments and an author's own,
 * whose content a browser does not show either; and each child Enscribe added, marked data-emd-added.
 */
function isLeftOut(node) {
  if (node.type === 'comment' || node.type === 'doctype') return true;
  if (node.type !== 'element') return false;
  return node.tagName === 'template' || Object.hasOwn(node.properties ?? {}, 'dataEmdAdded');
}

// ─── Blocks and words ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Children in a place that holds blocks: words written directly between blocks become one paragraph each run.
 * Enscribe's tree ends a section only where the next one starts, so what follows a section's end tag, before the next
 * section, joins it; the reader says so where it stands.
 */
function readBlocks(kids, reader) {
  const out = [];
  let run = [];
  let after = null;   // the section whose end tag the reading has passed, until the next section
  const close = () => {
    const words = trimEdges(run);
    if (words.length) out.push({ type: 'paragraph', children: words });
    run = [];
  };
  for (const [i, kid] of (kids ?? []).entries()) {
    if (isLeftOut(kid)) continue;
    // A list of references that stands in the body (#521; lib/back-matter.js listStandsInBody, the one statement)
    // ends the section before it, so what follows the list does not join that section.
    if (after && NAMES.get(kid.tagName)?.key === 'bibliography' && listStandsInBody(kids.map(asTreeNode), i, (n) => n.tagname === 'appendix')) after = null;
    if (after && !isBlankText(kid) && !isOutline(kid) && !standsApart(kid)) {
      say(reader, `What follows </${after.tagName}> joins that section in Enscribe's tree, which ends a section only where the next one starts: write it inside the section, or begin a section for it.`, null, kid, 'after-section');
      after = null;
    }
    if (kid.type === 'element' && isOutline(kid)) after = kid;
    if (kid.type === 'text') run.push(readText(kid, reader));
    else if (kid.type === 'element' && sitsInLine(kid)) run.push(...readElement(kid, reader));
    else if (kid.type === 'element') { close(); out.push(...readElement(kid, reader)); }
  }
  close();
  return out;
}

/** A read child as the one statement of where a list stands reads a node: an element by its vocabulary name. */
const asTreeNode = (kid) => (kid.type === 'element' ? { type: 'enscribeTag', tagname: NAMES.get(kid.tagName)?.key ?? kid.tagName }
  : kid.type === 'comment' ? { type: 'html', value: '<!---->' } : kid);

/** Whether a tag stands apart from the sections: the apparatus and the back matter, which structuring sets aside. */
const standsApart = (el) => el.type === 'element' && (APPARATUS_TAGS.has(NAMES.get(el.tagName)?.key) || BACK_MATTER_TAGS.has(NAMES.get(el.tagName)?.key));

/** Whether an element is a section or a book part: a tag whose content is its title. */
const isOutline = (el) => el.type === 'element' && TITLE_TAGNAME_MAP.has(NAMES.get(el.tagName)?.key);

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
  // Inside an element whose spaces HTML keeps, the text stands as typed, and says so to the page's writer.
  if (reader.keepSpaces) return made({ type: 'text', value: text.value, data: { keepsSpaces: true } }, text, reader);
  return made({ type: 'text', value: text.value.replace(/[ \t]*\n[ \t]*/g, '\n') }, text, reader);
}

/** Words without the spaces at their two ends, as a tag's content and a paragraph hold them. */
function trimEdges(nodes) {
  const out = [...nodes];
  if (out[0]?.type === 'text') out[0] = { ...out[0], value: out[0].value.replace(new RegExp(`^${SPACES}+`), '') };
  const last = out.length - 1;
  if (out[last]?.type === 'text') out[last] = { ...out[last], value: out[last].value.replace(new RegExp(`${SPACES}+$`), '') };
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
  // A book part's short name where the shorthand's name does not expand (every kind but an appendix stands only in a
  // book, #100): kept as written, its words shown, as the shorthand shows `<chapter>` in an article.
  if (named.shorthand && !shorthandExpandsIn(named.shorthand, { isBook: reader.docClass === 'book' })) {
    return [htmlElement(el, reader, `<${el.tagName}> stands only in a book: its words are shown as they stand.`)];
  }
  const { key } = named;
  if (named.whole) sayWholeName(el, named, reader);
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
  // A section's depth is its tag's: a section written inside a section of its own depth is, in Enscribe's tree, the
  // next section, not a part of this one.
  const depth = SECTION_DEPTH_MAP.get(named.key);
  for (const kid of kids) {
    const inner = kid.type === 'element' ? SECTION_DEPTH_MAP.get(NAMES.get(kid.tagName)?.key) : undefined;
    if (depth === undefined || inner === undefined || inner > depth) continue;
    const part = SECTION_TAGNAMES[depth] ? ` A part of a section is <${VOCABULARY[SECTION_TAGNAMES[depth]].html_name}>.` : '';
    say(reader, `A <${kid.tagName}> inside a <${el.tagName}> is the next section in Enscribe's tree, not a part of this one.${part}`, null, kid, 'section-in-section');
  }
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
  const partOf = (kid) => (kid.type === 'element' && partNames.has(NAMES.get(kid.tagName)?.key) ? NAMES.get(kid.tagName).key : null);
  const parts = [];
  let at = 0;
  for (; at < kids.length; at++) {
    const kid = kids[at];
    if (isBlankText(kid)) continue;
    const part = partOf(kid);
    if (!part || parts.some((p) => p.tagname === part)) break;
    parts.push(...readElement(kid, reader));
  }
  // A caption or a title written anywhere but first is neither the tag's nor part of its body (ehtml-spelling.md, "Tables").
  const body = (parts.length ? kids.slice(at) : kids).filter((kid) => {
    if (!partOf(kid)) return true;
    say(reader, `A <${kid.tagName}> comes first in <${el.tagName}>: this one is neither its ${partOf(kid)} nor part of its body.`, null, kid, 'part-not-first');
    return false;
  });
  const rows = body.find((kid) => kid.type === 'element' && kid.tagName === 'table');
  const tag = made(makeOpaqueTag(key, rows ? rowsText(rows) : keptText(body), { ...settings, contentHandler: handler }), el, reader);
  tag.form = 'long';
  if (parts.length) tag.parts = parts;
  if (rows) tag.data = { ...tag.data, emdBodyFrom: reader.number.get(rows) };
  if (handler === 'minipage') {
    // A minipage's body is a document of its own, which Enscribe reads from the shorthand's text (#886).
    say(reader, `<${el.tagName}> written in HTML is not read yet: its body is a document of its own, which Enscribe reads from the shorthand's text, so its words are shown as typed.`, tag, el, 'not-read-yet');
  }
  return tag;
}

/** The body of a tag that keeps its words: its text exactly, and any element written in it as its HTML (an <svg>). */
function keptText(kids) {
  return kids.map((kid) => (kid.type === 'text' ? kid.value : kid.type === 'element' ? toHtml(kid) : '')).join('');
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
function htmlElement(el, reader, why) {
  const unknown = el.tagName.startsWith(OWN);
  // In a strict document, the outermost tag the mode forbids is said; what stands inside it is not said again.
  const forbidden = !unknown && reader.strict && !reader.forbidden && !LIST_STRUCTURES.has(el.tagName);
  const keeps = KEEPS_SPACES.has(el.tagName);
  if (forbidden) reader.forbidden++;
  if (keeps) reader.keepSpaces++;
  // Its children as they stand: the reader makes no paragraph inside plain HTML.
  const children = readWords(el.children, reader);
  if (keeps) reader.keepSpaces--;
  if (forbidden) reader.forbidden--;
  // A slot attribute on a child of an Enscribe tag is a built file's, and reading drops it (ehtml-spelling.md,
  // "Reading a built file").
  const properties = { ...el.properties };
  if (reader.placed.has(el)) delete properties.slot;
  const node = made({ type: 'enscribeHtmlElement', tagName: el.tagName, properties, children }, el, reader);
  if (unknown) say(reader, why ?? `<${el.tagName}> is not a tag of Enscribe's: its words are shown as they stand.`, node, el, why ? 'not-here' : 'unknown-tag');
  if (forbidden) say(reader, `<${el.tagName}> is not in Enscribe's vocabulary, and this document is strict: write it with a tag of the vocabulary, or take the strict flag off the root.`, node, el, 'not-in-vocabulary');
  return node;
}

// ─── Settings ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Each entry's settings, flags and bare words by their names in lower case. An HTML parser gives every attribute's name
 * in lower case, so the reader matches a name without regard to capitals: `viewbox` sets SVG's `viewBox` (SPEC.md,
 * "What an attribute or a tag's words hold in HTML"; #949). No two names of one entry differ only in their capitals
 * (`packages/ehtml/test/data.test.js`).
 */
const DECLARED = new Map(Object.entries(VOCABULARY).map(([key, entry]) => {
  const attrs = entry.enscribe_attributes ?? {};
  const names = [...Object.keys(attrs.kwargs ?? {}), ...Object.keys(attrs.booleans ?? {}), ...(attrs.positional ?? []).map((p) => p.name)];
  return [key, new Map(names.map((name) => [name.toLowerCase(), name]))];
}));

/**
 * An element's attributes as the shorthand's settings (ehtml-spelling.md, "What a tag carries"): its id, its classes,
 * its flags (an attribute the entry names as a boolean: present is on, `="false"` is off), its bare words (an
 * attribute the entry names as a positional word) and its settings (every other attribute). Each name is the entry's
 * own, whatever the capitals it reaches the reader with (`DECLARED`).
 */
function settingsOf(el, named, reader) {
  const attrs = VOCABULARY[named.key].enscribe_attributes ?? {};
  const words = (attrs.positional ?? []).map((p) => p.name);
  const flags = attrs.booleans ?? {};
  const declared = DECLARED.get(named.key);
  const out = { id: null, classes: [], kwargs: { ...named.kwargs }, booleans: {}, positional: [] };
  for (const [property, value] of Object.entries(el.properties ?? {})) {
    const written = find(htmlSchema, property).attribute;
    const name = declared.get(written.toLowerCase()) ?? written;
    const text = Array.isArray(value) ? value.join(' ') : value === true ? '' : String(value);
    if (name === 'slot' && reader.placed.has(el)) continue;   // a built file's, placing the tag in its host's slot
    if (name === 'data-emd-note-id' && named.key === 'note' && el.children?.some((child) => child.tagName === 'template' && Object.hasOwn(child.properties ?? {}, 'dataEmdAdded'))) {
      out.id = text;
      continue;
    }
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

/**
 * Every element is closed with its closing tag (ehtml-spelling.md, "A paragraph that holds a block"). An Enscribe tag
 * that an HTML parser closed for the author has no closing tag of its own in the parser's record. When an element
 * written with HTML's own name whose entry declares a whole name (`html_name_whole`) was closed at the same place, the
 * parser cut it short there; else the author forgot the closing tag. Only the outermost Enscribe tag closed at a place
 * is said. Only a file read by the parser has the record: a page in a browser has none.
 */
function sayClosedByTheParser(nodes, parentOf, reader) {
  const closedEarly = (el) => el?.type === 'element' && el.data?.position && !el.data.position.closing;
  for (const el of nodes) {
    if (el.type !== 'element' || !el.tagName.startsWith(OWN) || !NAMES.has(el.tagName) || !closedEarly(el)) continue;
    const end = el.position?.end?.offset;
    let outer = false;
    let cut = null;
    for (let at = parentOf.get(el); at; at = parentOf.get(at)) {
      if (!closedEarly(at) || at.position?.end?.offset !== end) continue;
      if (at.tagName.startsWith(OWN) && NAMES.has(at.tagName)) outer = true;
      const entry = VOCABULARY[NAMES.get(at.tagName)?.key];
      if (entry?.html_name_whole && entry.html_name === at.tagName) cut ??= { at, whole: entry.html_name_whole };
    }
    if (outer) continue;
    if (cut) say(reader, `The <${cut.at.tagName}> ended inside <${el.tagName}>, where a block starts: a <${cut.at.tagName}> that holds it is written <${cut.whole}>.`, null, el, 'cut-short');
    else say(reader, `<${el.tagName}> has no closing tag.`, null, el, 'no-closing-tag');
  }
}

/** A copy of an element in which each Enscribe tag holds nothing: what stands directly in it, apart from their words. */
function withoutEnscribeWords(node) {
  if (node.type !== 'element') return node;
  if (node.tagName.startsWith(OWN) && NAMES.has(node.tagName)) return { ...node, children: [] };
  return { ...node, children: (node.children ?? []).map(withoutEnscribeWords) };
}

/**
 * A tag written with its whole name (`html_name_whole`, packages/ehtml/SPEC.md), asked of the parser (keeps-whole.js):
 * what stands directly in it that the element written with HTML's own name could not hold, apart from what an Enscribe
 * tag in it holds, is said and kept as written; and in the strict mode, a whole name where HTML's own name keeps all
 * the tag holds is said, so each tag has one spelling.
 */
function sayWholeName(el, named, reader) {
  const { html_name: own, html_name_whole: whole } = VOCABULARY[named.key];
  for (const kid of el.children ?? []) {
    if (kid.type !== 'element' || isLeftOut(kid) || (kid.tagName.startsWith(OWN) && NAMES.has(kid.tagName))) continue;
    if (!keepsWhole(own, toHtml(withoutEnscribeWords(kid)))) {
      say(reader, `<${kid.tagName}> cannot stand inside <${whole}>, which holds what a <${own}> holds: it stands between two paragraphs, so close the <${whole}> before it and open another after it. It is kept as written.`, null, kid, 'block-in-whole-name');
    }
  }
  if (reader.strict && keepsWhole(own, toHtml({ type: 'root', children: el.children ?? [] }))) {
    say(reader, `<${whole}> is not needed here: a <${own}> keeps all it holds, so it is written <${own}>.`, null, el, 'whole-name-not-needed');
  }
}

/** A message on the run's file, naming the tree node it is about and its place in the file. */
function say(reader, reason, node, from, rule) {
  reader.file?.message(reason, { place: from?.position, ancestors: node ? [node] : undefined, ruleId: rule, source: 'ehtml' });
}

const omit = (object, name) => Object.fromEntries(Object.entries(object ?? {}).filter(([k]) => k !== name));
