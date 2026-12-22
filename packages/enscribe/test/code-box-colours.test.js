// #17: an example of Enscribe source on a page takes the editor's colours (notes/specs/source-constructs.md, "Enscribe's
// source on a page"). A code box or a one-line code whose language word is `enscribe` (or `emd`) is written in the spans
// of the parts the walk gives, with the editor's classes; its text is the same; a box with no word, or another
// language's, stays plain; a mistake shown on purpose is marked as the editor marks it. Every input is written here.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

/** The page's HTML for a source (a fragment). */
function render(source) {
  const proc = buildEnscribePipeline({});
  const file = new VFile({ value: source });
  return String(proc.processSync(file));
}

/** Each <code> element of the page: its class and the markup inside it. */
const codes = (html) => [...html.matchAll(/<code\b([^>]*)>([\s\S]*?)<\/code>/g)].map(([, attrs, inner]) => ({ className: /class="([^"]*)"/.exec(attrs)?.[1] ?? '', inner }));

/** What a reader copies: the text, with the markup inside taken off. */
const textOf = (inner) => inner.replace(/<[^>]+>/g, '').replace(/&#x3C;/g, '<').replace(/&#x26;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The pieces of a code's markup: each span's classes and text. */
const spans = (inner) => [...inner.matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)].map(([, cls, text]) => `${cls.replace(/enscribe-source-/g, '')}:${textOf(text)}`);
/** Whether a piece with this text is a part of this kind (a piece is a span of its own, inside the spans of the parts that hold it). */
const has = (pieces, kind, text) => pieces.some((p) => { const at = p.lastIndexOf(':'); return p.slice(at + 1) === text && p.slice(0, at).split(' ').includes(kind); });

export async function run() {
  const example = '<aside type=note | A *note* with <b | bold> and $x$.>';

  // ── Each spelling of a box, and a one-line code, marked as Enscribe ──
  for (const [what, source, text] of [
    ['a <code-block>', `<code-block enscribe>\n${example}\n</code-block>\n`, `${example}\n`],
    ['a fence', `\`\`\`enscribe\n${example}\n\`\`\`\n`, `${example}\n`],
    ['the code sign', `<\`\`\`enscribe | ${example} \`\`\`>\n`, ` ${example} `],
    ['a one-line <code>', `A line: <code language=enscribe>${example}</code>.\n`, example],
  ]) {
    const [code] = codes(render(source));
    assert.ok(code, `${what}: the page holds the code`);
    assert.equal(code.className.split(' ')[0], 'language-enscribe', `${what}: the class is language-enscribe`);
    assert.equal(textOf(code.inner), text, `${what}: the text a reader copies is the text written`);
    const pieces = spans(code.inner);
    for (const [kind, piece] of [['bracket', '<'], ['tag-name', 'aside'], ['setting-name', 'type'], ['setting-value', '=note'], ['bar', '|'], ['tag-name', 'b'], ['md-mark', '*'], ['md-emphasis', 'note'], ['md-mark', '$'], ['md-math', 'x']]) {
      assert.ok(has(pieces, kind, piece), `${what}: "${piece}" is a ${kind} (pieces: ${pieces.slice(0, 14).join(' / ')})`);
    }
  }
  console.log('PASS: code-box-colours — a box (<code-block>, a fence, the code sign) and a one-line <code> marked enscribe are written in the parts\' spans, the text unchanged');

  // ── emd says the same ──
  {
    const a = render(`<code-block enscribe>\n${example}\n</code-block>\n`);
    const b = render(`<code-block emd>\n${example}\n</code-block>\n`);
    assert.equal(b, a, 'a box marked emd is the same page as one marked enscribe');
    console.log('PASS: code-box-colours — emd is enscribe, one class');
  }

  // ── A box with no word, and a box in another language, stay plain ──
  for (const [what, source] of [
    ['no word', `<code-block>\n${example}\n</code-block>\n`],
    ['another language', `<code-block python>\n${example}\n</code-block>\n`],
    ['a fence with no word', `\`\`\`\n${example}\n\`\`\`\n`],
    ['a one-line <code> with no language', `A line: <code>${example}</code>.\n`],
  ]) {
    const [code] = codes(render(source));
    assert.equal(spans(code.inner).length, 0, `${what}: no spans`);
    assert.ok(!/enscribe-source-/.test(code.inner) && !/language-enscribe/.test(code.className), `${what}: nothing of Enscribe's colours`);
  }
  console.log('PASS: code-box-colours — a box with no word, or another language\'s, stays plain');

  // ── Parts over the same characters are one span, with each one's class (the editor's order for them is not fixed) ──
  {
    const [code] = codes(render('<code-block enscribe>\n<bogus | x> and <b | <i | y>>\n</code-block>\n'));
    assert.ok(code.inner.includes('<span class="enscribe-source-tag-name enscribe-source-warning">bogus</span>'), `the unknown tag's name and its warning: ${code.inner}`);
    assert.ok(/<span class="enscribe-source-tag-words enscribe-source-tag"><span class="enscribe-source-bracket">&#x3C;<\/span><span class="enscribe-source-tag-name">i<\/span>/.test(code.inner), `a tag that is the whole of another's words: ${code.inner}`);
    console.log('PASS: code-box-colours — parts over the same characters are one span with each one\'s class');
  }

  // ── A mistake shown on purpose is marked as the editor marks it ──
  {
    const [code] = codes(render('<code-block enscribe>\nSome text <b | that is never closed\n\nThe next paragraph.\n</code-block>\n'));
    assert.ok(has(spans(code.inner), 'error', '<b |'), `the opening of the tag left open is an error: ${spans(code.inner).join(' / ')}`);
    console.log('PASS: code-box-colours — a tag left open on purpose is marked as an error, as in the editor');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().catch((err) => { console.error(err); process.exit(1); });
}
