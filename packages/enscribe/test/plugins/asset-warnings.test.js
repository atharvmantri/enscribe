// Every asset warning is said twice, in the same words: on the page and in the run (#862;
// notes/specs/data-store.md, "All @id errors are visible"). One function makes the warning and writes its
// message; no caller writes a message of its own beside it, so none is said twice in the run.
//
// One document for each caller of the warning. Two callers are not here: a table whose dataset names no
// format (the table's own read says that, data-table-read.test.js), and a minipage's <data>, whose
// message the sub-run loses (#568).

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../../src/interpreter/index.js';

const HEAD = '<meta type=article>\n<title | Callers>\n</meta>\n\n';

// [name, the document's body, the line the message is placed at]
const CASES = [
  ['fig: no such asset', '<fig src="@nope" | A picture.>\n', 5],
  ['fig: names a dataset', '<fig src="@d" | A picture.>\n\n<data>\n<dataset #d csv>\na,b\n</dataset>\n</data>\n', 5],
  ['fig: a format with no picture type', '<fig src="@p" | A picture.>\n\n<data>\n<fig #p bmp>QUJD</fig>\n</data>\n', 5],
  ['fig: no picture data', '<fig src="@p" | A picture.>\n\n<data>\n<fig #p png></fig>\n</data>\n', 5],
  ['table: no such dataset', '<table src="@nope" />\n', 5],
  ['table: a dataset of Markdown rows', '<table src="@m" />\n\n<data>\n<dataset #m md>\n| a |\n|---|\n| 1 |\n</dataset>\n</data>\n', 5],
  ['table: names a picture', '<table src="@p" />\n\n<data>\n<fig #p png>iVBORw0KGgo=</fig>\n</data>\n', 5],
  ['diagram: no such dataset', '<diagram mermaid src="@nope" />\n', 5],
  ['diagram: names a picture file', '<diagram mermaid src="@x" />\n\n<data>\n<fig #x src=x.png />\n</data>\n', 5],
  ['diagram: a dataset of another format', '<diagram mermaid src="@c" />\n\n<data>\n<dataset #c csv>\na,b\n</dataset>\n</data>\n', 5],
  ['diagram: a file path', '<diagram mermaid src=x.mmd />\n', 5],
  ['code: a file path', 'Some <code src=x.js /> here.\n', 5],
  ['code-block: a file path', '<code-block src=x.js></code-block>\n', 5],
  ['dataset: the pipe form', '<data>\n<dataset #s csv | a,b>\n</data>\n', 6],
  ['dataset: no id', '<data>\n<dataset csv>\na,b\n</dataset>\n</data>\n', 6],
  ['dataset: an id declared twice', '<data>\n<dataset #d csv>\na\n</dataset>\n</data>\n\n<data>\n<dataset #d csv>\nb\n</dataset>\n</data>\n', 12],
  ['fig: both a file and picture data', '<fig src="@p" | A picture.>\n\n<data>\n<fig #p png src=p.png>iVBORw0KGgo=</fig>\n</data>\n', 8],
];

// The page's words, as a reader reads them: the escapes undone, the page's curly quotes and arrows put back.
const plain = (s) => s
  .replace(/&#x3C;/g, '<').replace(/&#x26;/g, '&').replace(/&quot;/g, '"')
  .replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/→/g, '-->');

// The page's warnings, wherever they are: a declaration's warning goes to the top of the body, or of the
// document when it has no body.
function warningsOnPage(html) {
  return [...html.matchAll(/<div class="enscribe-asset-error"[^>]*?role="alert"(?: data-ref="[^"]*")?>([\s\S]*?)<\/div>/g)]
    .map((m) => plain(m[1]).replace(/^⚠ /, ''));
}

export function run() {
  const failed = [];
  for (const [name, body, line] of CASES) {
    try {
      const file = buildEnscribePipeline({}).processSync(HEAD + body);
      const page = warningsOnPage(String(file));
      assert.equal(page.length, 1, `the page shows one warning (it shows ${page.length})`);
      const said = file.messages.map((m) => ({ reason: plain(m.reason), line: m.line }));
      const same = said.filter((m) => m.reason === page[0]);
      assert.equal(same.length, 1,
        `the run says the page's words once\n  page: ${page[0]}\n  run:  ${said.map((m) => m.reason).join('\n        ') || '(nothing)'}`);
      assert.equal(same[0].line, line, 'the message is placed at the tag\'s line');
      const beside = said.filter((m) => m.reason.startsWith('asset-load:'));
      assert.deepEqual(beside, [], 'no message of a caller\'s own is written beside the warning');
      console.log(`PASS: #862 — ${name}: the page and the run say the same words, once`);
    } catch (err) {
      failed.push(name);
      console.log(`FAIL: #862 — ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
    }
  }
  if (failed.length) throw new Error(`asset-warnings: ${failed.length} of ${CASES.length} cases failed`);
}
