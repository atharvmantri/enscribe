// #990 — a parsed cell is read as the words of one line, as a Markdown table's cell is (table.md, "What 'parse' means").
//
// The cell reader (lib/parse-inline.js) read a cell as a whole document and kept any block it found, so a data table's
// cell `# of plots` showed a section holding "of plots", `- none` a list, `>65 years` a quotation. A Markdown table
// reads its cells as lines of words. So each cell below must show, in a data table that parses its cells and in a table
// written in HTML, what the same cell shows in a Markdown table; and markup still reads.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const CELLS = ['# of plots', '- none', '1. first', '>65 years', '*dry* year', '<b | bold> start'];

/** The words each body cell of the page's first table shows, in order. */
function cells(src) {
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(src)).replace(/>\s+</g, '><');
  const table = (/<table\b[\s\S]*?<\/table>/.exec(html) ?? [''])[0];
  return [...table.matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) => m[1].trim());
}

export async function run() {
  // In a pipe table a bar inside a cell is written `\|`, which the cell reads as a bar.
  const markdown = cells(`| Site |\n|---|\n${CELLS.map((c) => `| ${c.replace(/\|/g, '\\|')} |`).join('\n')}\n`);
  assert.equal(markdown.length, CELLS.length, 'the Markdown table shows every cell');
  assert.ok(markdown.includes('<i>dry</i> year') && markdown.includes('<b>bold</b> start'), `the Markdown table reads the markup: ${JSON.stringify(markdown)}`);

  const csv = cells(`<table csv +parse-text>\nSite\n${CELLS.map((c) => (/[,"]/.test(c) ? `"${c}"` : c)).join('\n')}\n</table>\n`);
  assert.deepEqual(csv, markdown, 'a data table that parses its cells shows each as a Markdown table does');

  const html = cells(`<table>\n<tr><th>Site</th></tr>\n${CELLS.map((c) => `<tr><td>${c}</td></tr>`).join('\n')}\n</table>\n`);
  assert.deepEqual(html, markdown, 'a table written in HTML shows each cell as a Markdown table does');

  console.log('PASS: cell-line — a cell that begins like a heading, a list item or a quotation shows as typed in a data table and in a table written in HTML, as in a Markdown table; markup still reads');
}
