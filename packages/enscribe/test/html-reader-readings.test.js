// How the engine's HTML reader builds five kinds of HTML (reply 9 to session 41, condition 5), and the fault
// parse5 8.1.1 fixes.
//
// The engine reads HTML with hast-util-from-html, which runs parse5, the HTML standard's parsing rules:
// the rows of a table written in HTML (plugins/html-table-cells.js) and KaTeX's output (handlers/math.js),
// each as a fragment. The rules for eHTML that a person writes by hand rest on what this reader builds,
// so a new parse5 must build these five the same way. Each is read twice: as a fragment, the way the engine
// reads, and as a whole page, the way a browser reads one.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { fromHtml } from 'hast-util-from-html';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

// The tree written back as tags and words, with no attributes (no input here has one).
function outline(nodes) {
  return nodes.map((n) => {
    if (n.type === 'text') return n.value;
    if (n.type !== 'element') return '';
    const inside = n.tagName === 'template' ? n.content.children : n.children;
    return `<${n.tagName}>${outline(inside)}</${n.tagName}>`;
  }).join('');
}

const asFragment = (html) => outline(fromHtml(html, { fragment: true }).children);
const asPage = (html) => {
  const root = fromHtml(`<!DOCTYPE html><body>${html}`);
  const page = root.children.find((n) => n.tagName === 'html');
  return outline(page.children.find((n) => n.tagName === 'body').children);
};

const CASES = [];
const test = (name, written, built) => CASES.push([name, () => {
  assert.equal(asFragment(written), built, 'read as a fragment, as the engine reads');
  assert.equal(asPage(written), built, 'read as a page, as a browser reads');
}]);

test('a <caption> outside a table is dropped; its words stay',
  '<div><caption>Steeping times.</caption><p>Tea.</p></div>',
  '<div>Steeping times.<p>Tea.</p></div>');

test('an <aside> inside a <p> ends the paragraph',
  '<p>Before <aside>A box.</aside> after.</p>',
  '<p>Before </p><aside>A box.</aside> after.<p></p>');

test('a tag with a hyphen inside a <p> does not end the paragraph',
  '<p>Before <emd-aside>A box.</emd-aside> after.</p>',
  '<p>Before <emd-aside>A box.</emd-aside> after.</p>');

test('/> closes nothing on an unknown tag: the words after it go inside it',
  '<p><emd-mark/>words after</p>',
  '<p><emd-mark>words after</emd-mark></p>');

test('words inside a <table> and outside a cell are moved out in front of it',
  '<table>stray words<tr><td>1</td></tr></table>',
  'stray words<table><tbody><tr><td>1</td></tr></tbody></table>');

// The fault parse5 8.1.1 fixes (GHSA-wp8c-jm64-5g84): two low surrogates in a row made parse5 7.0.0 to 8.1.0 throw
// a RangeError, and the whole render stopped. Only text already held as a JavaScript string can carry them (the
// browser's editor, a program that calls the engine); a file read as UTF-8, and a character reference, give U+FFFD.
const TWO_LOW = '\uDC00\uDC00';
CASES.push(['two low surrogates in a row are read as written, and a table holding them is drawn', () => {
  assert.equal(fromHtml(`a${TWO_LOW}b`, { fragment: true }).children[0].value, `a${TWO_LOW}b`);
  const html = String(buildEnscribePipeline({}).processSync(`<table |\n<tr><td>a${TWO_LOW}b</td></tr>\n>\n`));
  assert.ok(html.includes(`<td>a${TWO_LOW}b</td>`), 'the cell is drawn with its words');
}]);

export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`html-reader-readings: ${failed.length} of ${CASES.length} cases failed`);
}
