// A code or math sigil and the name it stands for are one tag, and their content is read alike (#488;
// notes/specs/shorthand-syntax.md, "Sigil-tag and DSL-tag verbatim content").
//
// Before, the names `<inline-code>`, `<inline-math>` and `<display-math>` were read as prose, and the step that
// draws code or mathematics found none there: the page showed an empty place, and nothing said so.

import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { LANGUAGES, getContentHandler } from '../src/core/dsl-registry.js';
import { SIGIL_TO_TAGNAME } from '../src/core/tagname-sigil-map.js';

const page = (source) => new JSDOM(String(buildEnscribePipeline({ embedResources: false, hoverPreviewMode: 'link', dslMode: 'live-link' }).processSync(source))).window.document;
const codes = (source) => [...page(source).querySelectorAll('code')].map((el) => el.textContent);
const errors = (doc) => doc.querySelectorAll('tag-error, parse-error').length;
/** The mathematics an equation holds, as its author typed it: KaTeX keeps it beside what it draws. */
const drawn = (el) => [...el.querySelectorAll('.katex-html')].map((k) => k.textContent.replace(/[\s​]+/g, '')).join('');

// Every notation inline code can be written in, with the code it holds. `null`: the notation cannot hold this code, and
// the page shows it cut short or an error. That is the notation's limit, unchanged: the sigil cannot know where its
// author meant it to end.
const NOTATIONS = {
  'Markdown':                   (c) => (c.includes('`') ? `\`\` ${c} \`\`` : `\`${c}\``),
  'the sigil':                  (c) => `<\`${c}\`>`,
  // A code sign takes settings only right after its back-tick (shorthand-syntax.md): its bar follows one.
  'the sigil with a setting':   (c) => `<\`text | ${c}\`>`,
  'the name, with a bar':       (c) => `<inline-code | ${c}>`,
  'the name, opened and closed': (c) => `<inline-code>${c}</inline-code>`,
  'the HTML name, opened and closed': (c) => `<code>${c}</code>`,
};
const CODES = [
  { code: 'hello', cut: [] },
  { code: '<`x`>', cut: ['the sigil', 'the sigil with a setting'] },     // holds the sigil's closer
  { code: '`lead', cut: ['the sigil'] },                               // begins with a backtick
  { code: '`', cut: ['the sigil'] },                                   // is one
  { code: 'a `> b', cut: ['the sigil', 'the sigil with a setting', 'the name, with a bar'] }, // a `>` that closes nothing
  { code: 'if (a > b) { c \\d }', cut: ['the name, with a bar'] },
];

export function run() {
  {
    let held = 0;
    for (const { code, cut } of CODES) {
      for (const [notation, write] of Object.entries(NOTATIONS)) {
        const source = `Words ${write(code)} after.\n`;
        const doc = page(source);
        const shown = [...doc.querySelectorAll('code')].map((el) => el.textContent.trim());
        const whole = shown.length === 1 && shown[0] === code && doc.querySelector('p').textContent.trim().endsWith('after.') && errors(doc) === 0;
        assert.equal(whole, !cut.includes(notation), `${notation}, code ${JSON.stringify(code)}: the page shows ${JSON.stringify(doc.querySelector('article-body, article')?.textContent.trim())}`);
        held++;
      }
    }
    console.log(`PASS: raw-text names — every notation of inline code shows the code it can hold (${held} cases)`);
  }

  // The six places of the note, and a table's cell.
  {
    const code = '<inline-code><`x`></inline-code>';
    const PLACES = {
      'a note': `Words<note | see ${code} here> after.`,
      'a heading': `# Use ${code} now\n\nText.`,
      'bold': `**see ${code}**`,
      'a list item': `- see ${code} here`,
      'a quotation': `> see ${code}`,
      'a caption': `<fig src=a.png>\n<caption | see ${code} here>\n</fig>`,
      'a table cell': `| a |\n|---|\n| ${code} |`,
    };
    for (const [place, source] of Object.entries(PLACES)) {
      assert.ok(codes(`${source}\n`).length >= 1 && codes(`${source}\n`).every((c) => c === '<`x`>'), `in ${place}: ${JSON.stringify(codes(`${source}\n`))}`);
    }
    console.log(`PASS: raw-text names — the long form holds its code in a note, a heading, bold, a list item, a quotation, a caption and a cell`);
  }

  // The arguments stand in the opener, as in the sigil.
  {
    const el = page('A <inline-code python #k .wide>`x`</inline-code> b.\n').querySelector('code');
    assert.deepEqual([el?.textContent, el?.id, el?.className], ['`x`', 'k', 'language-python wide'], 'the language, the id and the classes');
  }

  // Mathematics: what the sigil draws, the name draws.
  {
    const same = [
      ['A <$a^2$> b.', 'A <inline-math>a^2</inline-math> b.'],
      ['A <$a^2$> b.', 'A <inline-math | a^2> b.'],
      ['<$$ a = b $$>', '<display-math>\na = b\n</display-math>'],
      // A math sign takes no settings (#482): a bar in it is the formula's, as it is in the named tag.
      ['<$$ |x| = 1 $$>', '<display-math>\n|x| = 1\n</display-math>'],
      ['<$$ a = b $$>', '<display-math | a = b>'],
    ];
    for (const [sigil, name] of same) {
      const [a, b] = [sigil, name].map((s) => page(`${s}\n`).querySelector('inline-math, display-math'));
      assert.ok(drawn(a).length > 0 && drawn(a) === drawn(b) && a.id === b.id, `${JSON.stringify(name)} draws ${JSON.stringify(drawn(b))}, and the sigil ${JSON.stringify(drawn(a))}`);
      assert.equal(a.querySelector('equation-number')?.textContent, b.querySelector('equation-number')?.textContent, `${JSON.stringify(name)}: the same number`);
    }
    assert.equal(page('A <inline-math>a $> b</inline-math> c.\n').querySelector('p').textContent.trim().endsWith('c.'), true, 'mathematics that holds the sigil\'s closer is read to its closing tag');
    console.log(`PASS: raw-text names — <inline-math> and <display-math> draw what <$ … $> and <$$ … $$> draw (${same.length} pairs)`);
  }

  // No name can be left out again: each name a raw-text sigil stands for has that sigil's handler.
  {
    const names = Object.entries(SIGIL_TO_TAGNAME).filter(([sigil]) => LANGUAGES.has(sigil));
    assert.deepEqual(names.map(([, name]) => name).sort(), ['code-block', 'display-math', 'inline-code', 'inline-math']);
    for (const [sigil, name] of names) assert.equal(getContentHandler(name), getContentHandler(sigil), `<${name}> is read as its sigil ${sigil} is`);
    console.log('PASS: raw-text names — every name a code or math sigil stands for is read as the sigil is');
  }
}
