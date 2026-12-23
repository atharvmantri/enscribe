// The library of HTML documents in a browser (notes/specs/ehtml-spelling.md, "Where Enscribe's added parts go").
//
// A page written in eHTML loads the engine's bundle and calls `enscribe.defineElements()`. The library then makes each
// Enscribe tag a custom element. Once the page is read, and again whenever the author's tags change, it:
//
//   1. reads the root's elements into the tree (hast-util-from-dom, then the reader of elements), keeping, for each
//      element and text it read, the node of the page it came from;
//   2. makes the page Enscribe makes today from that tree, with the links (the rendering stage alone);
//   3. asks compartmentsOf what goes in each tag's compartment and which children each slot shows;
//   4. puts that into the page: each compartment in the tag's shadow root, each child into its slot by hand, the lists
//      as children marked `data-emd-added`;
//   5. hands each message to the console with the tag as the author wrote it, and the element itself.
//
// The author's tags, attributes and words are never changed. The library reads no file a second time: a message in a
// browser names the tag, not a line.

import { fromDom } from 'hast-util-from-dom';
import { find, html as htmlSchema, svg as svgSchema } from 'property-information';
import { VFile } from 'vfile';
import { VOCABULARY } from '@enscribejs/ehtml';
import { buildRenderingPipeline, KATEX_CDN_URL, DOCUMENT_FONTS_CDN_URL } from '../interpreter/index.js';
import { ENSCRIBE_PAGE_TREE } from '../core/file-data-keys.js';
import { readElements, enscribeKeyOf } from './read-elements.js';
import { compartmentsOf } from './compartments.js';

// Where the bundle was loaded from, when it is loaded: Enscribe's stylesheet stands beside it, as in a live folder.
const LOADED_FROM = typeof document !== 'undefined' ? document.currentScript?.src ?? null : null;

// The one rule the library adds to each compartment: the tag's own box steps aside, so the compartment stands in the
// page's flow as today's page does. Enscribe's stylesheet does the rest, inside the compartment as on today's page.
const HOST_RULE = ':host { display: contents; }';

/**
 * Make each Enscribe tag of the page a custom element, and work out the page.
 *
 * @param {object} [options]
 * @param {string} [options.stylesheet] - Enscribe's stylesheet (default.css); by default beside the bundle
 * @param {string} [options.katexCss] - KaTeX's stylesheet; by default from its CDN, as today's page links it
 * @param {string} [options.fontsCss] - the document fonts' stylesheet; by default from their CDN
 * @param {object} [options.engine] - the rendering stage's options
 * @returns {{ whenRead: () => Promise<void> }} `whenRead` settles when the page has been read and worked out
 */
export function defineElements(options = {}) {
  const doc = options.document ?? document;
  const at = (url) => new URL(url, doc.baseURI).href;
  const library = new Library(doc, {
    stylesheet: at(options.stylesheet ?? new URL('default.css', LOADED_FROM ?? doc.baseURI).href),
    katexCss: at(options.katexCss ?? KATEX_CDN_URL),
    fontsCss: at(options.fontsCss ?? DOCUMENT_FONTS_CDN_URL),
    engine: options.engine ?? { hoverPreviewMode: 'skip', katexCss: 'skip', documentFontsCss: 'skip', dslMode: 'live-link' },
  });
  const registry = doc.defaultView.customElements;
  for (const name of enscribeNames()) {
    if (registry.get(name)) continue;
    registry.define(name, class extends doc.defaultView.HTMLElement {
      connectedCallback() { library.ask(); }
    });
  }
  library.ask();
  return { whenRead: () => library.whenRead() };
}

/** The HTML names of the tags Enscribe acts on: each `emd-` name of the vocabulary, a book part's kinds included. */
function enscribeNames() {
  const names = new Set();
  for (const [key, entry] of Object.entries(VOCABULARY)) {
    if (entry._sourceFile !== `${key}.md`) continue;
    for (const name of [entry.html_name, ...(entry.shorthand_expansions ?? []).map((e) => e.html_name)]) {
      if (name && enscribeKeyOf({ type: 'element', tagName: name })) names.add(name);
    }
  }
  return names;
}

class Library {
  constructor(doc, settings) {
    this.doc = doc;
    this.settings = settings;
    this.pending = false;
    this.done = false;
    this.applying = false;
    this.waiting = [];
    this.observer = new doc.defaultView.MutationObserver((records) => {
      if (!this.applying && records.some((r) => !this.isOwn(r.target))) this.ask();
    });
  }

  /** Ask for one reading of the page, once the browser has read it; asks while one waits are the same reading. */
  ask() {
    if (this.applying || this.pending) return;
    this.pending = true;
    const begin = () => { this.pending = false; this.read(); };
    if (this.doc.readyState === 'loading') this.doc.addEventListener('DOMContentLoaded', begin, { once: true });
    else queueMicrotask(begin);
  }

  /** Settles when no reading waits and one has been done. */
  whenRead() {
    return !this.pending && this.done ? Promise.resolve() : new Promise((resolve) => this.waiting.push(resolve));
  }

  /** Whether a node is part of what Enscribe added (a marked child, or something inside one). */
  isOwn(node) {
    for (let at = node; at; at = at.parentNode) if (at.nodeType === 1 && at.hasAttribute('data-emd-added')) return true;
    return false;
  }

  read() {
    this.applying = true;
    this.observer.disconnect();
    try {
      this.linkInHead();
      for (const root of this.roots()) this.readRoot(root);
    } finally {
      this.applying = false;
      for (const root of this.roots()) this.observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
      this.done = true;
      for (const resolve of this.waiting.splice(0)) resolve();
    }
  }

  /** The page's documents: each outermost element whose name is the vocabulary's name for a class of document. */
  roots() {
    const classes = new Set(VOCABULARY.meta.enscribe_attributes.kwargs.type.values);
    const names = [...enscribeNames()].filter((name) => classes.has(enscribeKeyOf({ type: 'element', tagName: name })));
    return [...this.doc.querySelectorAll(names.join(','))].filter((el) => !el.parentElement?.closest(names.join(',')));
  }

  /** Enscribe's stylesheet, KaTeX's (its fonts are the document's) and the fonts', in the page's head, once each. */
  linkInHead() {
    for (const href of [this.settings.stylesheet, this.settings.katexCss, this.settings.fontsCss]) {
      if ([...this.doc.head.querySelectorAll('link[rel="stylesheet"]')].some((l) => l.href === href)) continue;
      const link = this.doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.setAttribute('data-emd-added', '');
      this.doc.head.append(link);
    }
  }

  readRoot(root) {
    // 1. The root's elements, read; each hast node keeps the page node it came from.
    const pageNode = new Map();
    const hast = fromDom(root, { afterTransform: (node, made) => pageNode.set(made, node) });
    const file = new VFile({ path: this.doc.location?.href });
    const { tree, nodes } = readElements(hast, { file });
    // 2. Today's page, with the links.
    const proc = buildRenderingPipeline(this.settings.engine);
    proc.stringify(proc.runSync(tree, file), file);
    const page = file.data[ENSCRIBE_PAGE_TREE];
    if (!page) return;
    // 3. Each tag's compartment.
    const result = compartmentsOf(nodes, page);
    // 4. Into the page. What an earlier reading added goes first.
    for (const old of root.querySelectorAll('[data-emd-added]')) old.remove();
    const added = new Map();
    const element = (link) => (link < nodes.length ? pageNode.get(nodes[link]) : added.get(link));
    for (const list of result.added) {
      const tag = this.doc.createElement(VOCABULARY[list.tag].html_name);
      tag.setAttribute('data-emd-added', '');
      tag.append(...list.children.map((n) => this.build(n)));
      added.set(list.link, tag);
    }
    for (const list of result.added) element(list.into)?.append(added.get(list.link));
    for (const [link, children] of result.lists) element(link)?.append(...children.map((n) => this.build(n)));
    for (const [link, { compartment, slots }] of result.tags) {
      const host = element(link);
      if (!host) continue;
      const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open', slotAssignment: 'manual' });
      shadow.replaceChildren(...this.styles(), ...compartment.map((n) => this.build(n)));
      for (const slot of slots) {
        const place = shadow.querySelector(slot.name ? `slot[name="${slot.name}"]` : 'slot:not([name])');
        place?.assign(...slot.shows.map(element).filter(Boolean));
      }
    }
    // 5. The messages, each with the tag as the author wrote it and the element itself.
    for (const message of file.messages) {
      const link = message.ancestors?.at(-1)?.data?.emdFrom;
      const el = link === undefined ? null : element(link);
      if (el?.nodeType === 1) console.warn(`${startTag(el)}: ${message.reason}`, el);
      else console.warn(message.reason);
    }
  }

  /** Each compartment's stylesheets: Enscribe's and KaTeX's, which a page's stylesheet does not reach, and the host rule. */
  styles() {
    const links = [this.settings.stylesheet, this.settings.katexCss].map((href) => {
      const link = this.doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      return link;
    });
    const style = this.doc.createElement('style');
    style.textContent = HOST_RULE;
    return [...links, style];
  }

  /**
   * A page node built from hast, element by element, so that it holds exactly what Enscribe made: a browser reading
   * the same HTML as text would move a `<caption>` out of a compartment or close a `<meta>`.
   */
  build(node, space = 'html') {
    const doc = this.doc;
    if (node.type === 'text') return doc.createTextNode(node.value);
    if (node.type === 'comment') return doc.createComment(node.value);
    if (node.type === 'raw') {
      const template = doc.createElement('template');
      template.innerHTML = node.value;
      return template.content;
    }
    if (node.type === 'root') {
      const fragment = doc.createDocumentFragment();
      fragment.append(...(node.children ?? []).map((c) => this.build(c, space)));
      return fragment;
    }
    if (node.type !== 'element') return doc.createDocumentFragment();
    const here = node.tagName === 'svg' ? 'svg' : space;
    const schema = here === 'svg' ? svgSchema : htmlSchema;
    const el = here === 'svg' ? doc.createElementNS('http://www.w3.org/2000/svg', node.tagName) : doc.createElement(node.tagName);
    for (const [property, value] of Object.entries(node.properties ?? {})) {
      if (value === null || value === undefined || value === false) continue;
      const info = find(schema, property);
      el.setAttribute(info.attribute, value === true ? '' : Array.isArray(value) ? value.join(info.commaSeparated ? ', ' : ' ') : String(value));
    }
    const inside = node.tagName === 'foreignObject' ? 'html' : here;
    el.append(...(node.children ?? []).map((c) => this.build(c, inside)));
    return el;
  }
}

/** An element's start tag, as the author wrote it (its name and attributes). */
function startTag(el) {
  const html = el.outerHTML;
  return html.slice(0, html.indexOf('>') + 1);
}
