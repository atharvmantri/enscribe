// Whether an element written with HTML's own name keeps some content whole, asked of an HTML parser
// (packages/ehtml/SPEC.md, `html_name_whole`; notes/specs/ehtml-spelling.md, "A paragraph that holds a block").
//
// A browser's parser ends some of HTML's elements early when certain content stands inside them, even inside another
// tag: a `<p>` ends where a paragraph or a list starts. This is the one place that asks. The vocabulary's test asks it
// to hold each entry's `html_name_whole` to the parser's facts; the reader asks it whether a tag written with its whole
// name needs that name, and whether something written directly in it is a block the element cannot hold.

import { fromHtml } from 'hast-util-from-html';

/** What HTML needs around an element for its parser to read the element in place: HTML's own rule, not Enscribe's. */
const AROUND = { dt: ['<dl>', '</dl>'], dd: ['<dl>', '</dl>'], summary: ['<details>', '</details>'], li: ['<ul>', '</ul>'] };

/** A tree's shape: each element's name and each piece of words, in order, spaces aside. */
function shape(nodes, out = []) {
  for (const node of nodes ?? []) {
    if (node.type === 'element') { out.push(`<${node.tagName}>`); shape(node.children, out); out.push(`</${node.tagName}>`); }
    else if (node.type === 'text' && node.value.trim()) out.push(node.value.replace(/\s+/g, ' ').trim());
  }
  return out.join('');
}

const findElement = (node, name) => {
  if (node.type === 'element' && node.tagName === name) return node;
  for (const kid of node.children ?? []) { const found = findElement(kid, name); if (found) return found; }
  return null;
};

/**
 * Whether an HTML parser, reading `<name>html</name>`, keeps `html` inside the element as it reads `html` alone.
 *
 * @param {string} name - an element's HTML name
 * @param {string} html - the content, as HTML
 * @returns {boolean}
 */
export function keepsWhole(name, html) {
  const [open, close] = AROUND[name] ?? ['<div>', '</div>'];
  const read = fromHtml(`${open}<${name}>${html}</${name}>${close}`, { fragment: true });
  const el = findElement(read, name);
  return Boolean(el) && shape(el.children) === shape(fromHtml(html, { fragment: true }).children);
}
