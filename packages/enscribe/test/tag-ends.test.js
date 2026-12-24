// Where a tag ends (#482): the cases of the issue that were still wrong on 23 December 2026.
//
//   - A tag that closes itself with spaces or tabs between the `/` and the `>` (`<code / >`) is the slash form, as
//     `<code />` is (shorthand-syntax.md, the finder's table of forms). The finder read it so, and the grammar wanted
//     `/>` with nothing between: the tag was an error.
//   - In a table's cell a tag's bar is written `\|` (source-constructs.md, `bar`), and the grammar is given it as `|`
//     (from-markdown.js, tableCellSource). The finder read `\|` as one unit of a setting there too, so a tag whose
//     words hold another tag ended at the inner tag's `>`.
import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const processed = (src) => buildEnscribePipeline({ embedResources: false, dslMode: 'skip' }).processSync(src);
const body = (src) => (String(processed(src)).match(/<article-body>([\s\S]*?)<\/article-body>/)?.[1] ?? '').replace(/\s+/g, ' ').trim();

export function run() {
  {
    const slash = body('A <code /> b.\n');
    for (const gap of [' ', '  ', '\t', ' \t ']) {
      const page = body(`A <code /${gap}> b.\n`);
      assert.ok(!page.includes('tag-error'), `<code /${JSON.stringify(gap)}> is no error: ${page}`);
      assert.equal(page, slash, `<code /${JSON.stringify(gap)}> is the slash form, as <code /> is`);
    }
    const ref = body('<fig #fig:a src=a.png | A.>\n\nSee <xref @fig:a / >.\n');
    assert.ok(!ref.includes('tag-error') && /See <a [^>]*>[^<]*<\/a>\./.test(ref), `a reference closed with "/ >" is a reference: ${ref}`);
    console.log('PASS: a tag closed with spaces or tabs between "/" and ">" is the slash form');
  }
  {
    const page = body('| a | b |\n|---|---|\n| <b \\| see <i>x</i> here> | d |\n');
    assert.ok(!page.includes('tag-error'), `no error: ${page}`);
    assert.ok(page.includes('<td><b>see <i>x</i> here</b></td>'), `the tag holds the tag in its words: ${page}`);
    const plain = body('| a | b |\n|---|---|\n| <b \\| see here> | d |\n');
    assert.ok(plain.includes('<td><b>see here</b></td>'), `without the inner tag, as before: ${plain}`);
    console.log('PASS: in a table cell, a tag written with \\| holds another tag in its words');
  }
}
