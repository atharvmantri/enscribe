// The name an author writes a tag with in HTML (`html_name`, packages/ehtml/SPEC.md;
// notes/specs/ehtml-spelling.md, "Names"). The vocabulary's own test holds the name's form: `emd-` and
// the entry's name, or a name with no hyphen. What only an HTML parser can say is held here, with jsdom,
// which follows the HTML standard's parsing and element interfaces:
//   - a name with no hyphen is HTML's own element: jsdom does not make it an HTMLUnknownElement;
//   - a browser's parser keeps such a tag whole: written around words and an <i>, it holds both. A void
//     element (one HTML never lets hold anything) is allowed only for a tag the vocabulary gives no content;
//   - an `emd-` name is a valid custom element name: jsdom makes it a plain HTMLElement, and the parser keeps
//     it whole inside a paragraph, which HTML's own block elements do not.

import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { VOCABULARY } from '@enscribejs/ehtml';

export function run() {
  const { window } = new JSDOM('<!DOCTYPE html><body></body>');
  const { document } = window;
  const primaries = Object.entries(VOCABULARY).filter(([key, spec]) => spec._sourceFile === `${key}.md`);
  let plain = 0;
  let own = 0;
  for (const [key, spec] of primaries) {
    const name = spec.html_name;
    if (name === undefined) continue;
    const made = document.createElement(name);
    if (name.startsWith('emd-')) {
      own++;
      assert.equal(made.constructor.name, 'HTMLElement', `<${key}>: html_name "${name}" is not a valid custom element name`);
      const p = JSDOM.fragment(`<p>one<${name}>two<i>three</i></${name}>four</p>`).firstChild;
      assert.equal(p.localName, 'p', `<${key}>: a paragraph holding <${name}> is not kept`);
      assert.equal(p.textContent, 'onetwothreefour', `<${key}>: the parser moves words out of a paragraph holding <${name}>`);
      continue;
    }
    plain++;
    assert.ok(!(made instanceof window.HTMLUnknownElement), `<${key}>: html_name "${name}" has no hyphen and is not an element of HTML's own`);
    const empty = !spec.content?.shape;
    const div = JSDOM.fragment(`<div><${name}>one<i>two</i></${name}></div>`).firstChild;
    const el = div.firstElementChild;
    assert.equal(el?.localName, name, `<${key}>: the parser drops <${name}> where an author writes it`);
    assert.equal(el.namespaceURI, 'http://www.w3.org/1999/xhtml', `<${key}>: <${name}> is read into another language (not HTML)`);
    if (el.childNodes.length === 0) {
      assert.ok(empty, `<${key}>: <${name}> is a void element in HTML, but the vocabulary gives the tag content`);
    } else {
      assert.equal(el.textContent, 'onetwo', `<${key}>: the parser does not keep <${name}> whole`);
      assert.ok(el.querySelector('i'), `<${key}>: the parser moves a tag out of <${name}>`);
    }
  }
  // A book part's kinds (ehtml-spelling.md, "A book's parts"): each HTML name under `book-part`'s
  // `shorthand_expansions` is a custom element name a paragraph keeps, as every emd- name is.
  for (const { shorthand, html_name: name } of VOCABULARY['book-part'].shorthand_expansions ?? []) {
    if (name === undefined) continue;
    own++;
    assert.equal(document.createElement(name).constructor.name, 'HTMLElement', `book part ${shorthand}: "${name}" is not a valid custom element name`);
    const p = JSDOM.fragment(`<p>one<${name}>two<i>three</i></${name}>four</p>`).firstChild;
    assert.equal(p.textContent, 'onetwothreefour', `book part ${shorthand}: the parser moves words out of a paragraph holding <${name}>`);
  }
  assert.ok(plain > 0 && own > 0, 'the vocabulary names tags both ways');
  console.log(`PASS: html_name — ${own} emd- names are custom element names a paragraph keeps; ${plain} plain names are HTML's own elements the parser keeps whole`);
}
