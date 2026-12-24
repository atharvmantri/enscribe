// The library of HTML documents in a browser (notes/specs/ehtml-spelling.md, "Where Enscribe's added parts go").
//
// A page written in eHTML loads dist/enscribe-elements.js, which loads the engine's bundle and calls
// `enscribe.defineElements()` (ehtml-spelling.md, "Loading the library"); a page that gives options loads the bundle and
// calls it itself. The library then makes each Enscribe tag a custom element. Once the page is read, and again whenever the author's tags change, it:
//
//   1. reads the root's elements into the tree (hast-util-from-dom, then the reader of elements), keeping, for each
//      element and text it read, the node of the page it came from;
//   2. makes the page Enscribe makes today from that tree, with the links (the rendering stage alone);
//   3. asks compartmentsOf what goes in each tag's compartment and which children each slot shows;
//   4. puts that into the page: each compartment in the tag's shadow root, each child into its slot by hand, the lists
//      and a note's marker as children marked `data-emd-added`, where a link reaches them. What the page already
//      holds, a built file's written compartments and marked children or an earlier reading's, is kept when it is what
//      this reading makes, so nothing is written again and nothing moves (ehtml-spelling.md, "When the library runs
//      on a built file");
//   5. hands each message to the console with the tag as the author wrote it, and the element itself.
//
// The author's tags, attributes and words are never changed. The library reads no file a second time: a message in a
// browser names the tag, not a line.

import { fromDom } from 'hast-util-from-dom';
import { find, html as htmlSchema, svg as svgSchema } from 'property-information';
import { VFile } from 'vfile';
import { buildRenderingPipeline, KATEX_CDN_URL, DOCUMENT_FONTS_CDN_URL } from '../interpreter/index.js';
import { ENSCRIBE_PAGE_TREE } from '../core/file-data-keys.js';
import { readElements, enscribeNames, rootNames } from './read-elements.js';
import { compartmentsOf, compartmentStylesheets } from './compartments.js';


// Where the bundle was loaded from, when it is loaded: Enscribe's stylesheet stands beside it, as in a live folder.
const LOADED_FROM = typeof document !== 'undefined' ? document.currentScript?.src ?? null : null;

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
  const doc = document;
  // Each address as given: a compartment links it as written, as a built file does (compartmentStylesheets).
  const library = new Library(doc, {
    stylesheet: options.stylesheet ?? new URL('default.css', LOADED_FROM ?? doc.baseURI).href,
    katexCss: options.katexCss ?? KATEX_CDN_URL,
    fontsCss: options.fontsCss ?? DOCUMENT_FONTS_CDN_URL,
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

class Library {
  constructor(doc, settings) {
    this.doc = doc;
    this.settings = settings;
    this.pending = false;
    this.done = false;
    this.applying = false;
    this.waiting = [];
    this.observer = new doc.defaultView.MutationObserver((records) => {
      if (!this.applying && records.some((r) => !this.isOwn(r.target) && this.concerns(r))) this.ask();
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

  /**
   * Whether a change concerns Enscribe. Inside a root tag, every change does, as the author's own HTML there is part of
   * the document. On a page whose root is its <body> (ehtml-spelling.md, "A document"), only a change in, to, or of an
   * Enscribe tag does: the rest of the page is the author's, and its scripts may change it at any time.
   */
  concerns(record) {
    const names = [...enscribeNames(), ...rootNames()].join(',');
    const touches = (node) => node?.nodeType === 1 && (node.matches(names) || Boolean(node.querySelector(names)));
    const within = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest(names);
    return Boolean(within(record.target)) || [...record.addedNodes, ...record.removedNodes].some(touches);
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
    const names = rootNames().join(',');
    const found = [...this.doc.querySelectorAll(names)].filter((el) => !el.parentElement?.closest(names));
    // A page with no root tag is one loose article, whose root is its <body> (ehtml-spelling.md, "A document").
    return found.length || !this.doc.body ? found : [this.doc.body];
  }

  /** Enscribe's stylesheet, KaTeX's (its fonts are the document's) and the fonts', in the page's head, once each. */
  linkInHead() {
    for (const href of [this.settings.stylesheet, this.settings.katexCss, this.settings.fontsCss]) {
      const wanted = new URL(href, this.doc.baseURI).href;
      if ([...this.doc.head.querySelectorAll('link[rel="stylesheet"]')].some((l) => l.href === wanted)) continue;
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
    // 3. Each tag's compartment.
    const result = compartmentsOf(nodes, file.data[ENSCRIBE_PAGE_TREE]);
    // 4. Into the page. The marked children each host should hold: what Enscribe adds there because a link leads to it
    // (the list tags, a note's marker), and the lists.
    const added = new Map();
    const element = (link) => (link < nodes.length ? pageNode.get(nodes[link]) : added.get(link));
    for (const part of result.added) added.set(part.link, this.build(part.node));
    const wanted = new Map();
    const want = (host, els) => wanted.set(host, [...(wanted.get(host) ?? []), ...els]);
    for (const part of result.added) want(element(part.into), [added.get(part.link)]);
    for (const [link, children] of result.lists) want(element(link), children.map((n) => this.build(n)));
    // A host keeps the marked children it holds when they are the ones wanted (a built file's, or an earlier
    // reading's); else they go, and the wanted ones take their place. A kept child stands for the one made.
    const holding = new Set([...root.querySelectorAll('[data-emd-added]')].map((el) => el.parentElement).filter((p) => !this.isOwn(p)));
    for (const host of new Set([...holding, ...wanted.keys()])) {
      const held = [...host.children].filter((c) => c.hasAttribute('data-emd-added'));
      const next = wanted.get(host) ?? [];
      if (sameHtml(this.doc, held, next)) {
        for (const [link, tag] of added) { const at = next.indexOf(tag); if (at >= 0) added.set(link, held[at]); }
        continue;
      }
      held.forEach((el) => el.remove());
      host.append(...next);
    }
    // Each compartment: kept when the page holds it as this reading makes it (its stylesheet links aside), else
    // written. Either way, each child is placed in its slot: a kept compartment can show children it did not show.
    for (const [link, { compartment, slots }] of result.tags) {
      const host = element(link);
      const made = compartment.map((n) => this.build(n));
      if (!host.shadowRoot || !sameHtml(this.doc, withoutLinks(host.shadowRoot), made)) {
        const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open', slotAssignment: 'manual' });
        shadow.replaceChildren(...this.links(compartment), ...made);
      }
      this.place(host.shadowRoot, slots, element);
    }
    // 5. The messages, each with the tag as the author wrote it and the element itself.
    for (const message of file.messages) {
      const link = message.ancestors?.at(-1)?.data?.emdFrom;
      const el = link === undefined ? null : element(link);
      if (el?.nodeType === 1) console.warn(`${startTag(el)}: ${message.reason}`, el);
      else console.warn(message.reason);
    }
  }

  /**
   * Put each child into its slot. A compartment the library made places them by hand; one a built file wrote, by each
   * child's slot attribute, which is set only where it is not already the one wanted, so a page that holds its
   * compartments as they should be is not touched.
   */
  place(shadow, slots, element) {
    for (const slot of slots) {
      const shown = slot.shows.map(element);
      if (shadow.slotAssignment === 'manual') {
        shadow.querySelector(slot.name ? `slot[name="${slot.name}"]` : 'slot:not([name])').assign(...shown);
        continue;
      }
      for (const el of shown) {
        if (el?.nodeType !== 1) continue;
        if (slot.name && el.getAttribute('slot') !== slot.name) el.setAttribute('slot', slot.name);
        if (!slot.name && el.hasAttribute('slot')) el.removeAttribute('slot');
      }
    }
  }

  /**
   * A compartment's stylesheet links, which a page's own stylesheets do not reach: Enscribe's (the host's rules are in
   * it), and KaTeX's when the compartment holds mathematics, as a built file links them (compartmentStylesheets).
   */
  links(compartment) {
    return compartmentStylesheets(compartment, this.settings).map((href) => {
      const link = this.doc.createElement('link');
      link.setAttribute('rel', 'stylesheet');
      link.setAttribute('href', href);
      return link;
    });
  }

  /**
   * A page node built from hast, element by element, so that it holds exactly what Enscribe made: a browser reading
   * the same HTML as text would move a `<caption>` out of a compartment.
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

/** Whether some page nodes are, as HTML, these nodes (a slot attribute, which only places a child, aside). */
function sameHtml(doc, nodes, others) {
  const html = (list) => {
    const holder = doc.createElement('template');
    holder.content.append(...list.map((n) => n.cloneNode(true)));
    for (const el of holder.content.children) el.removeAttribute('slot');
    return holder.innerHTML;
  };
  return html(nodes) === html(others);
}

/** A shadow root's nodes, its stylesheet links left out. */
function withoutLinks(shadow) {
  return [...shadow.childNodes].filter((n) => !(n.nodeType === 1 && n.localName === 'link' && n.getAttribute('rel') === 'stylesheet'));
}

/** An element's start tag, as the author wrote it (its name and attributes). */
function startTag(el) {
  const html = el.outerHTML;
  return html.slice(0, html.indexOf('>') + 1);
}
