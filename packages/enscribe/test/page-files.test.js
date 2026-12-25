// A page carries the files its parts need (design-stored-examples-1, reply 39).
//
// A page with a note gets the hover preview's files: Tippy's two stylesheets and the preview's own, and
// the Popper, Tippy and preview scripts. A page with a margin note also gets the margin column's
// stylesheet. The vocabulary's three stored <note> examples checked this by holding the whole text of
// those files. Now they hold only the example (example-render.test.js, item 5 of its normalization), and
// this test checks the files once: the page must hold each file's whole text.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import {
  getTippyCss, getTippyLightBorderCss, getHoverPreviewCss, getPopperJs, getTippyJs, getHoverPreviewJs,
} from '../src/interpreter/assets/hover-preview-assets.js';
import { MARGIN_CSS } from '../src/interpreter/assets/margin-css.js';

// Each file a page may carry, by the name a failure gives, with a function that gives its text.
const PREVIEW_FILES = {
  "Tippy's stylesheet": getTippyCss,
  "Tippy's light-border stylesheet": getTippyLightBorderCss,
  "the hover preview's stylesheet": getHoverPreviewCss,
  "Popper's script": getPopperJs,
  "Tippy's script": getTippyJs,
  "the hover preview's script": getHoverPreviewJs,
};
const MARGIN_FILES = { ...PREVIEW_FILES, "the margin column's stylesheet": () => MARGIN_CSS };

/** The names of the files whose whole text the page does not hold. */
export function missingFiles(html, files) {
  return Object.entries(files).filter(([, text]) => !String(html).includes(text())).map(([name]) => name);
}

// The pipeline as the vocabulary's examples are rendered (example-render.test.js).
const render = (source) => String(buildEnscribePipeline({}).processSync(source));

export async function run() {
  const withNote = render('Some words<note | A note of mine.>.\n');
  assert.deepEqual(missingFiles(withNote, PREVIEW_FILES), [], "a page with a note carries each of the hover preview's files");

  const withMarginNote = render('A term<note position=margin | A margin note of mine.>.\n');
  assert.deepEqual(missingFiles(withMarginNote, MARGIN_FILES), [],
    "a page with a margin note carries each of the hover preview's files and the margin column's stylesheet");

  console.log("PASS: page-files — a page with a note carries the hover preview's six files, and a page with a margin note the margin column's stylesheet too");
}
