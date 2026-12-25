// What Enscribe does with each Markdown form an author is likely to type (#817; notes/specs/idioms.md, "The rows").
//
// One list, four readers: the guard (test/markdown-forms.test.js) renders each row's example alone and holds what
// happens to the row; the docs generator writes the Authoring Guide's chapter "What Markdown works" from it, and every
// line that names an element's Markdown form (markdownFormOf); the coverage generator counts the tags the language
// reads from Markdown (isIdiomRow, tagsOfRow); and the tips read their words here. A row says what Enscribe does
// today, not what it should do: when Enscribe changes, the guard fails, and the same commit changes the row. So there
// is no list of known failures.
//
// A row:
//   id        a name for the row, unique
//   from      where an author knows the form from: CommonMark, GitHub, Pandoc, or HTML (typed in Markdown)
//   type      the example an author would type, or several: each is rendered alone
//   shown     what the chapter's "You type" column says: the codes in it are taken from the examples
//   happens   works (as a Markdown reader expects) | differs (it works, but differently) | as-typed (the page shows
//             the characters, as any words are shown)
//   says      the chapter's words for what happens
//   becomes   the nodes the gate makes of the examples (a tag's name, the name the page writes a node with, or a
//             node's kind), each held by one example at least
//   warns     the rules of the warnings the run says for each example, if any
//   shows     the page's words, exactly, for each example (spaces taken as one)
//   html      words the page's HTML holds, for a difference only the HTML shows
//   ruled     the issue of a ruling that will change the form (2026-12-08): the chapter says so; the guard does not
//             read it
//   tip       the kind of tip the run says for the first example (MARKDOWN_TIPS): the chapter shows its words as the
//             run says them, and the guard holds that the run says it, and no tip for a row that names none
//
// Every example below was written for this table.

import { VOCABULARY } from '@enscribejs/ehtml';
import { ENSCRIBE_TIPS_SAID } from './file-data-keys.js';
import { placeFile } from './message-file.js';

const row = (fields) => Object.freeze({ ...fields, type: Object.freeze([].concat(fields.type)) });

export const MARKDOWN_FORMS = Object.freeze([
  // ── Works ────────────────────────────────────────────────────────────────────────────────────────────
  row({ id: 'heading-1', from: 'CommonMark', type: '# A heading\n\nWords.', shown: '`# A heading`',
    happens: 'works', becomes: ['section'], says: 'a section' }),
  row({ id: 'heading-2', from: 'CommonMark', type: '## A smaller heading\n\nWords.', shown: '`## A smaller heading`',
    happens: 'works', becomes: ['sub-section'], says: 'a sub-section' }),
  row({ id: 'heading-3', from: 'CommonMark', type: '### A third heading\n\nWords.', shown: '`### A third heading`',
    happens: 'works', becomes: ['sub-sub-section'], says: 'a sub-sub-section' }),
  row({ id: 'heading-closed', from: 'CommonMark', type: '## Methods ##\n\nWords.', shown: '`## Methods ##`',
    happens: 'works', becomes: ['sub-section'], html: ['<h2>Methods</h2>'],
    says: 'a sub-section: the closing signs are not part of its title' }),
  row({ id: 'heading-no-space', from: 'CommonMark', type: '#NoSpace heading', shown: '`#NoSpace heading`',
    happens: 'works', shows: ['#NoSpace heading'], says: 'words: as in CommonMark, a heading needs a space after its signs' }),
  row({ id: 'paragraphs', from: 'CommonMark', type: 'One paragraph.\n\nAnother paragraph.',
    shown: 'a blank line between two paragraphs', happens: 'works', becomes: ['paragraph'], says: 'two paragraphs' }),
  row({ id: 'line-end', from: 'CommonMark', type: 'One line\nand the next line.', shown: 'a line end inside a paragraph',
    happens: 'works', shows: ['One line and the next line.'], says: 'one paragraph: the line end is a space' }),
  row({ id: 'quote', from: 'CommonMark', type: ['> A quoted line.', '> Outer.\n>\n> > Inner.'],
    shown: '`> A quoted line.`, and `> >` for a quotation inside it', happens: 'works', becomes: ['blockquote'],
    says: 'a quotation' }),
  row({ id: 'bullets', from: 'CommonMark', type: ['- one\n- two', '* one\n* two', '+ one\n+ two'],
    shown: '`- one`, `* one` or `+ one`, an item on each line', happens: 'works', becomes: ['list'], html: ['<ul>'],
    says: 'a bulleted list' }),
  row({ id: 'numbers', from: 'CommonMark', type: ['1. one\n2. two', '1) one\n2) two'],
    shown: '`1. one` or `1) one`, an item on each line', happens: 'works', becomes: ['list'], html: ['<ol>'],
    says: 'a numbered list' }),
  row({ id: 'numbers-start', from: 'CommonMark', type: '3. three\n4. four', shown: '`3. three` as the first item',
    happens: 'works', html: ['<ol start="3">'], says: 'a numbered list that starts at 3' }),
  row({ id: 'list-nested', from: 'CommonMark', type: '- one\n  - inner\n- two', shown: '`  - inner`, indented under an item',
    happens: 'works', becomes: ['list'], html: ['<ul> <li>inner</li> </ul>'], says: 'a list inside the item' }),
  row({ id: 'list-loose', from: 'CommonMark', type: '- one\n\n- two', shown: 'a blank line between items',
    happens: 'works', html: ['<li>one</li>'], says: 'the same list: a blank line between items changes nothing (#484)' }),
  row({ id: 'fence', from: 'CommonMark', type: ['```python\nx = 1\n```', '~~~python\nx = 1\n~~~', '```\nx = 1\n```'],
    shown: '```` ``` ```` or `~~~` on lines of their own, with or without a language', happens: 'works',
    becomes: ['code-block'], says: 'a code block' }),
  row({ id: 'rule', from: 'CommonMark', type: ['Words.\n\n---\n\nMore words.', 'Words.\n\n***\n\nMore words.'],
    shown: '`---` or `***` on a line of its own, between paragraphs', happens: 'works', becomes: ['thematicBreak'],
    says: 'a rule' }),
  row({ id: 'italic', from: 'CommonMark', type: ['Some *slanted* words.', 'Some _slanted_ words.'],
    shown: '`*slanted*` or `_slanted_`', happens: 'works', becomes: ['i'], says: 'italic' }),
  row({ id: 'bold', from: 'CommonMark', type: ['Some **bold** words.', 'Some __bold__ words.'],
    shown: '`**bold**` or `__bold__`', happens: 'works', becomes: ['b'], says: 'bold' }),
  row({ id: 'bold-italic', from: 'CommonMark', type: 'Some ***both*** words.', shown: '`***both***`',
    happens: 'works', becomes: ['i', 'b'], says: 'italic and bold' }),
  row({ id: 'code', from: 'CommonMark', type: ['Some `code` words.', 'Some ``a ` b`` words.'],
    shown: '`` `code` ``, or ``` ``a ` b`` ``` for code that holds a backtick', happens: 'works',
    becomes: ['inline-code'], says: 'code' }),
  row({ id: 'escape', from: 'CommonMark', type: 'A \\*star\\* kept.', shown: '`\\*`', happens: 'works',
    shows: ['A *star* kept.'], says: 'the character itself: the backslash keeps it from being read' }),
  row({ id: 'entity', from: 'CommonMark', type: 'Fish &amp; chips &copy; 2026.', shown: '`&copy;`, or another character written by its name',
    happens: 'works', shows: ['Fish & chips © 2026.'], says: 'the character it names' }),
  row({ id: 'comment', from: 'CommonMark', type: 'Words. <!-- a comment -->', shown: '`<!-- a comment -->`',
    happens: 'works', shows: ['Words.'], says: 'nothing on the page' }),
  row({ id: 'table', from: 'GitHub', type: '| Crop | Yield |\n|------|-------|\n| Wheat | 3.1 |',
    shown: 'rows between bars, with a line of dashes under the first', happens: 'works', becomes: ['table'],
    says: 'a table' }),
  row({ id: 'table-cells', from: 'GitHub', type: ['| a | b |\n|---|---|\n| **bold** | `code` |', '| a | b |\n|---|---|\n| x \\| y | z |'],
    shown: '`**bold**`, `` `code` ``, or a bar written with a backslash before it, in a cell', happens: 'works', becomes: ['table'],
    html: ['<td><b>bold</b></td>', '<td><code>code</code></td>', '<td>x | y</td>'],
    says: 'a table whose cells hold bold, code, or a bar' }),
  row({ id: 'table-alignment', from: 'GitHub', type: '| a | b |\n|:--|--:|\n| 1 | 2 |',
    shown: 'colons in the line under the first row: `:--`, `--:`', happens: 'works', becomes: ['table'],
    html: ['<td align="left">1</td>', '<td align="right">2</td>'], says: 'a table whose columns are aligned as the colons say' }),
  row({ id: 'strikethrough', from: 'GitHub', type: 'Some ~~struck~~ words.', shown: '`~~struck~~`', happens: 'works',
    becomes: ['s'], says: 'struck through' }),
  row({ id: 'address', from: 'GitHub', type: ['See https://example.com today.', 'See www.example.com today.', 'Write to me@example.com today.'],
    shown: '`https://example.com`, `www.example.com` or `me@example.com` in a sentence', happens: 'works',
    becomes: ['a'], says: 'a link' }),
  row({ id: 'math-inline', from: 'Pandoc', type: 'Energy $E = mc^2$ here.', shown: '`$E = mc^2$`', happens: 'works',
    becomes: ['inline-math'], says: 'mathematics in the line' }),
  row({ id: 'math-display', from: 'Pandoc', type: '$$\nE = mc^2\n$$', shown: '`$$` on lines of their own, the formula between',
    happens: 'works', becomes: ['display-math'], says: 'mathematics on a line of its own' }),
  row({ id: 'typography', from: 'Pandoc', type: '"Quoted" -- and --- dashes...', shown: '`"Quoted"`, `--`, `---`, `...`',
    happens: 'works', shows: ['“Quoted” – and — dashes…'], says: 'curly quotes, an en dash, an em dash, an ellipsis' }),
  row({ id: 'html-tags-enscribe-has', from: 'HTML',
    type: ['Water is H<sub>2</sub>O.', 'It is 2<sup>10</sup>.', 'Press <kbd>Ctrl</kbd> now.', '<details>\n<summary>More</summary>\nHidden words.\n</details>'],
    shown: '`<sub>`, `<sup>`, `<kbd>`, `<details>`', happens: 'works', becomes: ['sub', 'sup', 'kbd', 'details'],
    says: 'the same, as Enscribe has these tags' }),

  // ── Works today, and a ruling will change it ─────────────────────────────────────────────────────────
  row({ id: 'setext', from: 'CommonMark', type: ['A heading\n=========\n\nWords.', 'A heading\n---------\n\nWords.'],
    shown: 'a line of `===` or `---` under a heading', happens: 'works', becomes: ['section', 'sub-section'],
    says: 'a section, or a sub-section', ruled: 480 }),
  row({ id: 'indented-code', from: 'CommonMark', type: 'Words.\n\n    x = 1', shown: 'four spaces before a line',
    happens: 'works', becomes: ['code-block'], says: 'a code block', ruled: 480 }),
  row({ id: 'hard-break', from: 'CommonMark', type: ['One line  \nand the next line.', 'One line\\\nand the next line.'],
    shown: 'two spaces, or `\\`, at a line\'s end', happens: 'works', becomes: ['br'], says: 'a line break', ruled: 481 }),
  row({ id: 'heading-4', from: 'CommonMark', type: ['#### A fourth heading', '##### A fifth heading', '###### A sixth heading'],
    shown: '`####` to `######`', happens: 'works', becomes: ['h4', 'h5', 'h6'], warns: ['heading-depth-out-of-range'],
    says: 'a plain heading, below the three levels of sections, with a warning', ruled: 481 }),

  // ── Works differently ────────────────────────────────────────────────────────────────────────────────
  row({ id: 'tasks', from: 'GitHub', type: '- [ ] to do\n- [x] done', shown: '`- [ ] to do`, `- [x] done`',
    happens: 'differs', becomes: ['list'], html: ['<li>[ ] to do</li>'], says: 'a list, each box shown as typed (#481)' }),
  row({ id: 'single-tilde', from: 'Pandoc', type: ['Some ~struck~ words.', 'Water is H~2~O.'],
    shown: '`~struck~`, and Pandoc\'s subscript `H~2~O`', happens: 'differs', becomes: ['s'], html: ['<s>2</s>'],
    says: 'struck through, as GitHub reads one tilde, so a subscript is struck through too (#896). Enscribe\'s subscript is `H_{2}O`.' }),
  row({ id: 'alert', from: 'GitHub', type: '> [!NOTE]\n> Useful words.', shown: '`> [!NOTE]`', happens: 'differs',
    becomes: ['blockquote'], html: ['[!NOTE]'], says: 'a quotation that begins with the words `[!NOTE]`' }),
  row({ id: 'front-matter', from: 'Pandoc', type: '---\ntitle: A title\nauthor: A. Author\n---\n\nWords.',
    shown: '`---`, then `title: A title`, then `---`', happens: 'differs', becomes: ['thematicBreak', 'sub-section'],
    says: 'a rule, then a sub-section whose title is the lines between (#896). Enscribe\'s form is `<meta>`.' }),
  row({ id: 'heading-id', from: 'Pandoc', type: '# Methods {#sec-methods}\n\nWords.', shown: '`# Methods {#sec-methods}`',
    happens: 'differs', becomes: ['section'], html: ['<h2>Methods {#sec-methods}</h2>'],
    says: 'a section whose title holds `{#sec-methods}`. Enscribe\'s form is `<# #sec:methods | Methods #>`.' }),
  row({ id: 'code-braces', from: 'Pandoc', type: ['```{r}\nx <- 1\n```', '```{.python #b}\nx = 1\n```'],
    shown: '```` ```{r} ```` or ```` ```{.python #b} ````', happens: 'differs', becomes: ['code-block'],
    warns: ['fence-braces'], tip: 'braces', html: ['class="language-{r}"', 'class="language-{.python" id="b}"'],
    says: 'a code block whose language is `{r}`, or `{.python` with the id `b}`' }),
  row({ id: 'math-label', from: 'Pandoc', type: '$$\nE = mc^2 \\label{eq:e}\n$$', shown: '`\\label{eq:e}` in the mathematics',
    happens: 'differs', becomes: ['display-math'], warns: ['label-inside'], tip: 'math-label', says: 'the formula, with no number and no label' }),
  row({ id: 'math-backslash', from: 'Pandoc', type: 'Energy \\(E = mc^2\\) here.', shown: '`\\(E = mc^2\\)`',
    happens: 'differs', shows: ['Energy (E = mc^2) here.'],
    says: 'the words `(E = mc^2)`: each backslash is an escape, as in CommonMark' }),
  row({ id: 'address-in-brackets', from: 'CommonMark', type: 'See <https://example.com>.', shown: '`<https://example.com>` in a sentence',
    happens: 'differs', warns: ['unknown-tag'], html: ['&#x3C;https ://example.com>'],
    says: 'the address with a space after `https` (#485), and a warning that `https` is no tag' }),
  row({ id: 'address-in-brackets-alone', from: 'CommonMark', type: '<https://example.com>', shown: '`<https://example.com>` alone on a line',
    happens: 'differs', html: ['<tag-error>'], says: 'an error on the page: the tag has no closing tag' }),
  row({ id: 'email-in-brackets', from: 'CommonMark', type: 'Write to <me@example.com>.', shown: '`<me@example.com>`',
    happens: 'differs', warns: ['unknown-tag'], html: ['&#x3C;me>'], says: '`<me>`: the rest of the address is lost (#896)' }),
  row({ id: 'html-list', from: 'HTML', type: '<ul>\n<li>one</li>\n</ul>', shown: '`<ul>` and `<li>`', happens: 'differs',
    warns: ['item-outside-a-list', 'raw-html-passthrough', 'unknown-tag'], html: ['&#x3C;li>'], tip: 'html-tag',
    says: 'the tags as text: `<li>` stands only in a list, and is said, and `</li>` passes through as HTML; the message for `<ul>` ends with the tip toward `<list>`' }),
  row({ id: 'html-picture-alone', from: 'HTML', type: '<img src="cup.png" alt="A cup">', shown: '`<img src="cup.png" alt="A cup">` alone on a line',
    happens: 'differs', html: ['<tag-error>', 'Enscribe\'s tag for a picture is'],
    says: 'an error on the page: the tag has no closing tag, and the error ends with the tip for `<img>`' }),

  // ── Shown as typed ───────────────────────────────────────────────────────────────────────────────────
  row({ id: 'link', from: 'CommonMark', type: ['See [my site](https://example.com).', 'See [my site](https://example.com "The title").'],
    shown: '`[my site](https://example.com)`, with or without a title', happens: 'as-typed', warns: ['markdown-as-typed'], tip: 'link',
    says: 'shown as typed, the address inside a link' }),
  row({ id: 'named-link', from: 'CommonMark', type: ['See [my site][site].\n\n[site]: https://example.com', 'See [site].\n\n[site]: https://example.com'],
    shown: '`[my site][site]` or `[site]`, and the line `[site]: https://example.com`', happens: 'as-typed', warns: ['markdown-as-typed'], tip: 'named-link',
    says: 'shown as typed, the address in the line a link' }),
  row({ id: 'picture', from: 'CommonMark', type: '![A cup](cup.png)', shown: '`![A cup](cup.png)`', happens: 'as-typed', warns: ['markdown-as-typed'], tip: 'picture',
    says: 'shown as typed' }),
  row({ id: 'footnote', from: 'GitHub', type: 'A claim.[^1]\n\n[^1]: The note.', shown: '`[^1]`, and the line `[^1]: The note.`',
    happens: 'as-typed', warns: ['markdown-as-typed'], tip: 'footnote', says: 'shown as typed' }),
  row({ id: 'note-inline', from: 'Pandoc', type: 'A claim.^[The note.]', shown: '`^[The note.]`', happens: 'as-typed',
    says: 'shown as typed. Enscribe\'s note is `<^ The note.>`.' }),
  row({ id: 'superscript', from: 'Pandoc', type: 'It is 2^10^.', shown: '`2^10^`', happens: 'as-typed',
    says: 'shown as typed. Enscribe\'s superscript is `2^{10}`.' }),
  row({ id: 'citation', from: 'Pandoc', type: ['As shown [@lark2020].', 'As @lark2020 shows.'], shown: '`[@lark2020]` or `@lark2020`',
    happens: 'as-typed', says: 'shown as typed. Enscribe\'s citation is `<cite @lark2020>`.' }),
  row({ id: 'definition-list', from: 'Pandoc', type: 'Term\n: Its definition.', shown: '`Term`, then `: Its definition.`',
    happens: 'as-typed', says: 'shown as typed, on one line' }),
  row({ id: 'fenced-div', from: 'Pandoc', type: '::: {.note}\nA fenced div.\n:::', shown: '`::: {.note}`', happens: 'as-typed',
    says: 'shown as typed, on one line' }),
  row({ id: 'span', from: 'Pandoc', type: 'Some [marked]{.x} words.', shown: '`[marked]{.x}`', happens: 'as-typed',
    says: 'shown as typed' }),
  row({ id: 'line-block', from: 'Pandoc', type: '| A line\n| Another line', shown: '`| A line`', happens: 'as-typed',
    says: 'shown as typed, on one line' }),
  row({ id: 'latex-command', from: 'Pandoc', type: 'Some \\emph{latex} words.', shown: '`\\emph{latex}`', happens: 'as-typed',
    says: 'shown as typed' }),
  row({ id: 'emoji', from: 'GitHub', type: 'Well done :tada:', shown: '`:tada:`', happens: 'as-typed', says: 'shown as typed' }),
  row({ id: 'html-picture', from: 'HTML', type: 'A cup: <img src="cup.png" alt="A cup"> here.', shown: '`<img src="cup.png" alt="A cup">` in a sentence',
    happens: 'as-typed', warns: ['unknown-tag'], tip: 'html-tag', says: 'shown as typed' }),
  row({ id: 'html-heading', from: 'HTML', type: '<h1>A heading</h1>', shown: '`<h1>A heading</h1>`', happens: 'as-typed',
    warns: ['unknown-tag'], tip: 'html-tag', says: 'shown as typed' }),
  row({ id: 'html-tags-enscribe-lacks', from: 'HTML', type: ['<div class="note">\nA div.\n</div>', 'Some <span class="x">spanned</span> words.'],
    shown: '`<div class="note">`, `<span class="x">`', happens: 'as-typed', warns: ['unknown-tag'], says: 'shown as typed, with the warning that the tag is no tag of Enscribe\'s' }),
  row({ id: 'html-break', from: 'HTML', type: ['One<br>two.', 'One<br />two.'], shown: '`<br>` or `<br />`', happens: 'as-typed',
    warns: ['unknown-tag'], says: 'shown as typed, with the warning that `br` is no tag', ruled: 481 }),
]);

/**
 * Whether a row is one of the Markdown forms the language reads (an idiom): it works, it is written in Markdown (not an
 * HTML tag typed in it), and no ruling is about to change it. The coverage counts its tags, and the vocabulary's
 * Registers lists name it (notes/specs/idioms.md, "The rows").
 */
export const isIdiomRow = (row) => row.happens === 'works' && row.from !== 'HTML' && !row.ruled;

/**
 * The tags of the vocabulary the gate makes of a row's examples, each read as a file holds it (ending with a line
 * end): the outermost ones, each with what it holds, so a list's items are the list's, and the list's Markdown form is
 * its items' too (#484). The gate's lift is handed in, so this module needs no reading of its own: the coverage generator and
 * markdownFormOf ask it with the engine's.
 *
 * @param {object} row - a row of MARKDOWN_FORMS
 * @param {(source: string) => import('mdast').Root} lift - the gate's lift (liftToCanonicalMdast)
 * @returns {Set<string>}
 */
export function tagsOfRow(row, lift) {
  const tags = new Set();
  for (const example of row.type) {
    (function walk(node) {
      // A tag the row makes is its outermost one, with what it holds: a list's items are the list's (#484).
      if (node.type === 'enscribeTag' && VOCABULARY[node.tagname]) {
        tags.add(node.tagname);
        return;
      }
      for (const child of node.children ?? []) walk(child);
      if (Array.isArray(node.content)) for (const child of node.content) walk(child);
    })(lift(example.endsWith('\n') ? example : `${example}\n`));
  }
  return tags;
}

/**
 * Each element's Markdown form, for the lines of its pages that name it (notes/specs/idioms.md, "The rows"): tag →
 * the first row, in the table's order, that the language reads (isIdiomRow) and whose examples the gate makes into
 * that one tag. Every tag such a row makes has a row of its own, or this stops with an error: so every tag the
 * coverage counts as read from Markdown has its form named, and the coverage and the pages cannot disagree.
 *
 * @param {(source: string) => import('mdast').Root} lift - the gate's lift (liftToCanonicalMdast)
 * @returns {Map<string, object>} tag → its row
 */
export function markdownFormOf(lift) {
  const form = new Map();
  const madeBy = new Map(); // tag → the ids of the rows that make it
  for (const row of MARKDOWN_FORMS.filter(isIdiomRow)) {
    const tags = tagsOfRow(row, lift);
    for (const tag of tags) madeBy.set(tag, [...(madeBy.get(tag) ?? []), row.id]);
    const [tag] = tags;
    if (tags.size === 1 && !form.has(tag)) form.set(tag, row);
  }
  const unnamed = [...madeBy].filter(([tag]) => !form.has(tag));
  if (unnamed.length) {
    const which = unnamed.map(([tag, ids]) => `<${tag}> (made with other tags by ${ids.join(', ')})`).join('; ');
    throw new Error(`No row of Markdown forms makes ${which} alone, so its pages cannot name its form: give it a row of its own in core/markdown-forms.js (idioms.md, "The rows").`);
  }
  return form;
}

// ── The tips (#817; notes/specs/idioms.md, "What the run says where a form is not read") ──────────────────
//
// The words, as Ariel approved them (2026-12-18, with <fig>; the braces tip 2026-12-22), written in Markdown, the
// codes in backticks: the chapter "What Markdown works" shows them so. `%name%` stands for a word of the author's own
// text, filled from it. The terminal, the browser's console, a strict mark's hover and the page's error box show the
// same words in plain text, without the backticks (tipText's `plain`).

export const MARKDOWN_TIPS = Object.freeze({
  link: 'Enscribe does not read Markdown links, so `%typed%` shows as typed. Write `<a %address% | %words%>`.',
  picture: 'Enscribe does not read Markdown pictures, so `%typed%` shows as typed. Write `<fig src=%address% | %words%>`.',
  footnote: 'Enscribe does not read Markdown footnotes, so `%typed%` and its line `%line%` show as typed. Write the note where it belongs: `<^ %note%>`.',
  // A footnote whose line is not in sight (a strict mark on the reference alone): the same words, without the line.
  'footnote-alone': 'Enscribe does not read Markdown footnotes, so `%typed%` shows as typed. Write the note where it belongs: `<^ …>`.',
  'named-link': 'Enscribe does not read Markdown\'s named links, so the line `%typed%` shows as typed. Write the address where the link stands: `<a %address% | …>`.',
  'math-label': 'In Enscribe a label goes on the tag, not inside the mathematics, so `\\label{%label%}` is not a label. Write `<%tag% #%label%>` … `</%tag%>`.',
  'html-tag': 'unknown tag `<%tag%>`. %counterpart%.',
  'html-counterpart': 'Enscribe\'s tag for %what% is `<%element%>`: `%write%`',
  braces: 'Enscribe does not read Pandoc\'s braces on a code block\'s first line, so ```` %typed% ```` gives the code the language `%language%`. Write ```` %write% ````.',
  'braces-id': 'Enscribe does not read Pandoc\'s braces on a code block\'s first line, so ```` %typed% ```` gives the code the language `%language%` and the id `%id%`. Write ```` %write% ````.',
});

/** Words in plain text: each code without its backticks (a code span as CommonMark reads it, one space each side). */
export const plainWords = (text) => text.replace(/(`+)( ?)([\s\S]*?)\2\1(?!`)/g, '$3');

/**
 * The words of a tip, filled from the author's own text.
 *
 * @param {string} kind - a key of MARKDOWN_TIPS
 * @param {Record<string, string>} fields - the words each `%name%` stands for
 * @param {{ plain?: boolean }} [o] - plain text (the default), or Markdown with the codes in backticks
 * @returns {string}
 */
export function tipText(kind, fields, { plain = true } = {}) {
  const template = MARKDOWN_TIPS[kind];
  if (!template) throw new Error(`markdown-forms: no tip of the kind "${kind}"`);
  const words = template.replace(/%(\w+)%/g, (_, name) => {
    if (fields[name] === undefined) throw new Error(`markdown-forms: the tip "${kind}" needs %${name}%`);
    return fields[name];
  });
  return plain ? plainWords(words) : words;
}

/** The HTML tags an element stands for (the vocabulary's `html_counterparts`, packages/ehtml/SPEC.md): tag → entry. */
const COUNTERPARTS = new Map();
for (const [element, spec] of Object.entries(VOCABULARY)) {
  for (const [tag, { what, write }] of Object.entries(spec?.html_counterparts ?? {})) {
    if (!COUNTERPARTS.has(tag)) COUNTERPARTS.set(tag, { element, what, write });   // an alias comes after its element
  }
}

/**
 * The tip for an HTML tag Enscribe has a tag of its own for, built from the tag as written: its `src` and its words.
 * Null for any other tag. With no full stop, for a message to end with: plain text, or Markdown (`plain: false`).
 *
 * @param {{ tagname: string, kwargs?: object, words?: string }} tag
 * @param {{ plain?: boolean }} [o]
 * @returns {string|null}
 */
export function counterpartTip({ tagname, kwargs, words }, { plain = true } = {}) {
  const entry = COUNTERPARTS.get(String(tagname).toLowerCase());
  if (!entry) return null;
  const fill = { src: kwargs?.src ?? '…', words: words?.trim() || '…' };
  const write = entry.write.replace(/\{(src|words)\}/g, (_, name) => fill[name]);   // a function: the author's `$` stays
  return tipText('html-counterpart', { what: entry.what, element: entry.element, write }, { plain });
}

/** A message's origin, `source:rule`, as its two parts. */
function originParts(origin) {
  const at = String(origin).indexOf(':');
  return at === -1 ? { ruleId: origin } : { source: origin.slice(0, at), ruleId: origin.slice(at + 1) };
}

/**
 * Say a tip on the run's one channel for warnings: its words in plain text, and on the message, for the chapter "What
 * Markdown works", its kind (`tip`) and its words in Markdown (`markdown`), so the page shows what the run says.
 *
 * @param {import('vfile').VFile} file
 * @param {string} kind - the row's name for the tip (`tip` in MARKDOWN_FORMS)
 * @param {string} markdown - the tip's words in Markdown
 * @param {object} [place] - the node the message is about, or a point
 * @param {string} origin - the message's `source:rule`
 * @param {object} [node] - with a point for `place`: the node the message names
 * @returns {object|undefined} the message, where the file gives one back
 */
export function sayTip(file, kind, markdown, place, origin, node) {
  const text = plainWords(markdown);
  const message = node && place && !place.type
    ? file.message(text, { ancestors: [node], place, ...originParts(origin) })
    : file.message(text, place, origin);
  if (message) {
    message.tip = kind;
    message.markdown = markdown;
  }
  return message;
}

/**
 * What the run has said in the file a place stands in (ENSCRIBE_TIPS_SAID), made when first asked for; none where the
 * run's file has no data. A document written over several files keeps a record for each: a chapter's or an included
 * file's tips are counted on their own (#619; idioms.md, "What the run says where a form is not read").
 */
function said(file, place) {
  if (!file?.data) return null;
  const records = (file.data[ENSCRIBE_TIPS_SAID] ??= new Map());
  const where = placeFile(place) ?? '';
  if (!records.has(where)) records.set(where, { kinds: new Map(), keys: new Set(), forms: new WeakMap() });
  return records.get(where);
}

/**
 * Say a tip once for its kind in a file (idioms.md, "What the run says where a form is not read"): the first at its
 * place, and each later one counted on it, "(and 2 more in this file)". A form already counted (`seen`: an object and
 * a key, the gate run again over a tree it has read) is not counted again.
 *
 * @param {import('vfile').VFile} file
 * @param {string} kind
 * @param {string} markdown - the tip's words in Markdown
 * @param {{ node?: object, point?: object, origin: string, seen?: [object, string] }} o
 */
export function sayTipOnce(file, kind, markdown, { node, point, origin, seen }) {
  const record = said(file, point ?? node?.position);
  if (record && seen) {
    const [owner, key] = seen;
    const keys = record.forms.get(owner) ?? new Set();
    if (keys.has(key)) return;
    keys.add(key);
    record.forms.set(owner, keys);
  }
  const earlier = record?.kinds.get(kind);
  if (earlier) {
    earlier.count += 1;
    const more = ` (and ${earlier.count - 1} more in this file)`;
    if (earlier.message) {
      earlier.message.markdown = earlier.markdown + more;
      earlier.message.reason = earlier.message.message = plainWords(earlier.markdown) + more;
    }
    return;
  }
  const message = sayTip(file, kind, markdown, point ?? node, origin, point ? node : undefined);
  record?.kinds.set(kind, { message, markdown, count: 1 });
}

/**
 * Whether a key (an HTML tag's tip, by its name) is said for the first time in the file `node` stands in; true where
 * the run's file keeps none.
 *
 * @param {import('vfile').VFile} file
 * @param {string} key
 * @param {object} [node] - the node the tip is about
 */
export function firstTip(file, key, node) {
  const record = said(file, node?.position);
  if (!record) return true;
  if (record.keys.has(key)) return false;
  record.keys.add(key);
  return true;
}
