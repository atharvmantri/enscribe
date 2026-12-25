// A page carries the files its parts need (design-stored-examples-1, reply 39).
//
// A page with a note gets the hover preview's files: Tippy's two stylesheets and the preview's own, and the Popper,
// Tippy and preview scripts. A page with a margin note also gets the margin column's stylesheet. The vocabulary's three
// stored <note> examples checked this by holding the whole text of those files, in the order the page writes them.
// Now they hold only the example (example-render.test.js, item 5 of its normalization), and this test checks the
// files once. Each file's whole text must stand in the page once, before the document, and in this order: a script
// that runs before the one it needs breaks every preview. A page with a plain note gets no margin stylesheet.
//
// The fixture pages link the preview's script from a copy that render-fixtures.js writes (fixtures/page-files). This
// test also checks that the copy is the script the pipeline writes, so a page never links a stale one.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import {
  getTippyCss, getTippyLightBorderCss, getHoverPreviewCss, getPopperJs, getTippyJs, getHoverPreviewJs,
} from '../src/interpreter/assets/hover-preview-assets.js';
import { MARGIN_CSS } from '../src/interpreter/assets/margin-css.js';
import { PREVIEW_JS_PATH } from './render-fixtures.js';

// Each file a page may carry, by the name a failure gives, with a function that gives its text, in the order the page
// writes them: the stylesheets, then the scripts, each library before the script that uses it.
const PREVIEW_FILES = {
  "Tippy's stylesheet": getTippyCss,
  "Tippy's light-border stylesheet": getTippyLightBorderCss,
  "the hover preview's stylesheet": getHoverPreviewCss,
  "Popper's script": getPopperJs,
  "Tippy's script": getTippyJs,
  "the hover preview's script": getHoverPreviewJs,
};
const MARGIN = { "the margin column's stylesheet": () => MARGIN_CSS };

/** What is wrong with the files the page holds: each must stand once, before the document, in the order given. */
export function misplacedFiles(html, files) {
  const page = String(html);
  const documentAt = page.indexOf('<article');
  const wrong = [];
  let last = -1;
  for (const [name, text] of Object.entries(files)) {
    const words = text();
    const at = page.indexOf(words);
    if (at < 0) { wrong.push(`${name}: missing`); continue; }
    if (page.indexOf(words, at + words.length) >= 0) wrong.push(`${name}: more than once`);
    if (documentAt >= 0 && at > documentAt) wrong.push(`${name}: after the document`);
    if (at < last) wrong.push(`${name}: ahead of a file it should follow`);
    last = Math.max(last, at);
  }
  return wrong;
}

// The pipeline with its defaults, as example-render.test.js builds it. That test also writes
// `<config heading-links=false />` ahead of each example, which adds no file.
const render = (source) => String(buildEnscribePipeline({}).processSync(source));

export async function run() {
  const withNote = render('Some words<note | A note of mine.>.\n');
  assert.deepEqual(misplacedFiles(withNote, PREVIEW_FILES), [], "a page with a note holds each of the hover preview's files once, before the document, in order");
  assert.ok(!withNote.includes(MARGIN_CSS), 'a page with a plain note holds no margin stylesheet');

  const withMarginNote = render('A term<note position=margin | A margin note of mine.>.\n');
  assert.deepEqual(misplacedFiles(withMarginNote, { ...PREVIEW_FILES, ...MARGIN }), [],
    "a page with a margin note holds the hover preview's files and then the margin column's stylesheet, once each, before the document");

  assert.equal(readFileSync(PREVIEW_JS_PATH, 'utf8'), getHoverPreviewJs(),
    'the preview script the fixture pages link is the one the pipeline writes (run node test/render-fixtures.js)');

  console.log("PASS: page-files — a page with a note holds the hover preview's six files once each, in order, before the document; a margin note adds the margin column's stylesheet; the fixture pages' copy of the preview script is current");
}
