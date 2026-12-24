// Where a tag ends (#482): the cases of the issue that were still wrong on 23 December 2026.
//
//   - A tag that closes itself with spaces or tabs between the `/` and the `>` (`<code / >`) is the slash form, as
//     `<code />` is (shorthand-syntax.md, the finder's table of forms). The grammar wanted `/>` with nothing between,
//     so the tag was an error; and the finder kept the slash across a space but not across a tab, so with a tab it
//     read the opener of a long form, which in a block took in the rest of the document.
//   (The other case of 23 December, a tag written with `\|` in a table's cell, waits for a question: the finder does not
//   know that it reads a cell. status-tag-boundaries-question-1.md.)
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
    // The finder's half: with a tab, a block's opener and a line's are the slash form too, not a long form's opener.
    assert.equal(body('<aside /\t>\n\nAfter.\n'), body('<aside />\n\nAfter.\n'), 'a block closed with "/\\t>" is the slash form');
    assert.equal(body('A <code /\t> b </code> c.\n'), body('A <code /> b </code> c.\n'), 'a tag in a line closed with "/\\t>" is the slash form');
    const ref = body('<fig #fig:a src=a.png | A.>\n\nSee <xref @fig:a / >.\n');
    assert.ok(!ref.includes('tag-error') && /See <a [^>]*>[^<]*<\/a>\./.test(ref), `a reference closed with "/ >" is a reference: ${ref}`);
    console.log('PASS: a tag closed with spaces or tabs between "/" and ">" is the slash form');
  }
}
