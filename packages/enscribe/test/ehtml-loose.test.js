// Plain HTML in an HTML document, loose and strict (notes/specs/ehtml-spelling.md, "Strict and loose"; reply 5,
// conditions g and h).
//
// loose.html is the spec's own example: a `<div class="box">` holding a paragraph with a reference, beside the
// figure it points to. The div stays as written, and the reference inside it shows "figure 1"; nothing is said
// about the div. strict.html is the same document with the strict flag on its root: the div is said, with its line
// in the file, and the page still holds it.

import assert from 'node:assert/strict';
import { readFixture, renderHtmlFixture } from './ehtml-helpers.js';

const lineOf = (name, text) => readFixture(name).split('\n').findIndex((line) => line.includes(text)) + 1;

export function run() {
  const box = /<div class="box">\s*<p>See <a href="#fig:cup" class="xref">figure 1<\/a>\.<\/p>\s*<\/div>/;

  const loose = renderHtmlFixture('loose.html');
  assert.match(loose.html, box, 'the box stays as written, and the reference inside it shows "figure 1"');
  assert.deepEqual(loose.file.messages.map((m) => m.reason), [], 'a loose document says nothing of plain HTML');
  console.log('PASS: a loose document keeps a <div> as written, and reads the reference inside it');

  const strict = renderHtmlFixture('strict.html');
  assert.match(strict.html, box, 'the strict document still renders the box');
  const said = strict.file.messages.filter((m) => /\bdiv\b/.test(m.reason));
  assert.equal(said.length, 1, 'the strict document says one thing about the div');
  assert.equal(said[0].line, lineOf('strict.html', 'class="box"'), 'the message names the div\'s line');
  console.log('PASS: a strict document flags a <div> where it stands, and still renders it');
}
