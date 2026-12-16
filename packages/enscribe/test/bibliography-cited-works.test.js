// #155 — a list of references holds the works cited where it stands; `type=full` asks for every work.
//
// What must hold (packages/ehtml/elements/bibliography.md; notes/specs/interpreter.md §3.12):
//   - a work in a library that the document does not cite is in no list, wherever the cited ones are cited;
//   - the list in a chapter, the list of a book and the list of an article follow the one rule;
//   - `type=full` lists every work of the libraries, with no citation needed, and says so on the page;
//   - a type there is none of yet shows the cited works, with a message.
//
// Every input is written here.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const book = (key, name) => `@book{${key}, author = {${name}, A}, title = {The ${name}}, year = {2001}}\n`;
const library = (...keys) => `<data>\n<library bibtex |\n${keys.map((k) => book(k, k[0].toUpperCase() + k.slice(1))).join('')}>\n</data>\n`;

/** A document rendered: its page, its messages, and the keys of each list of references, in order. */
function render(source) {
  const file = buildEnscribePipeline({ embedResources: false }).processSync(source);
  const page = String(file);
  const lists = [...page.matchAll(/<bibliography[^>]*>[\s\S]*?<\/bibliography>/g)].map((m) => [...m[0].matchAll(/data-csl-entry-id="([^"]+)"/g)].map((k) => k[1]));
  return { page, lists, messages: file.messages.map((m) => String(m.reason)) };
}
const article = (body) => `<meta type=article>\n<title | One>\n</meta>\n\n${body}\n`;

export function run() {
  // ── 1. The list holds the cited works, wherever they are cited ──
  {
    const { lists, messages } = render(article(`<abstract | Abstract <cite @ash>.>

Text <cite @birch>.<note | Note <cite @cedar>.>

<table md +parse-text caption="T" |
| A |
|---|
| <cite @elm> |
>

<aside | Aside <cite @fir>.>

<theorem name="N" | Theorem <cite @gorse>.>

<minipage | Box <cite @ivy>.>

${library('ash', 'birch', 'cedar', 'elm', 'fir', 'gorse', 'ivy', 'yew')}`));
    assert.deepEqual(lists, [['ash', 'birch', 'cedar', 'elm', 'fir', 'gorse', 'ivy']], 'every cited work, and `yew`, cited nowhere, in no list');
    assert.deepEqual(messages, [], 'nothing is said of a work no one cites');
    console.log('PASS: #155 — the list holds the works cited in text, an abstract, a note, a cell, an aside, a theorem and a box; a work cited nowhere is not in it');
  }

  // ── 2. The same where the author places the list ──
  {
    const { lists, page } = render(article(`Text <cite @birch>.\n\n<bibliography #works />\n\n${library('ash', 'birch')}`));
    assert.deepEqual(lists, [['birch']]);
    assert.ok(page.includes('<bibliography id="works">'), 'the list keeps its id, and says nothing of a type');
    console.log('PASS: #155 — a list the author places holds the cited works alone');
  }

  // ── 3. A book: its list holds what the book cites, a chapter's what the chapter cites ──
  {
    const { lists } = render(`<meta type=book>\n<title | B>\n</meta>\n\n<chapter | One>\n\nText <cite @ash>.\n\n<chapter | Two>\n\nText <cite @birch>.\n\n${library('ash', 'birch', 'yew')}`);
    assert.deepEqual(lists, [['ash', 'birch']]);
    console.log("PASS: #155 — a book's list holds the works the book cites");
  }

  // ── 4. type=full: every work, the cited ones and the rest ──
  {
    const { lists, page, messages } = render(article(`Text <cite @birch>.\n\n<bibliography type=full />\n\n${library('ash', 'birch', 'yew')}`));
    assert.deepEqual([...lists[0]].sort(), ['ash', 'birch', 'yew']);
    assert.ok(page.includes('<bibliography data-bibliography-type="full">'), 'the page says what the list is');
    assert.deepEqual(messages, []);
    console.log('PASS: #155 — `type=full` lists every work of the libraries');
  }

  // ── 5. type=full with no citation: a reading list ──
  {
    const { lists, messages } = render(article(`Read these.\n\n<bibliography type=full />\n\n${library('ash', 'yew')}`));
    assert.deepEqual([...lists[0]].sort(), ['ash', 'yew']);
    assert.deepEqual(messages, []);
    console.log('PASS: #155 — a `type=full` list needs no citation');
  }

  // ── 6. No citation and no request: nothing is added, and a list the author places is empty, and says so ──
  {
    assert.deepEqual(render(article(`Text.\n\n${library('ash')}`)).lists, []);
    const placed = render(article(`Text.\n\n<bibliography />\n\n${library('ash')}`));
    assert.deepEqual(placed.lists, [[]]);
    assert.ok(placed.page.includes('No citations resolved.') && placed.messages.some((m) => m.startsWith('bibliography:')));
    const none = render(article('Text.\n\n<bibliography type=full />'));
    assert.ok(none.page.includes('No citations resolved.'), 'a full list of no library is empty too');
    console.log('PASS: #155 — a list that holds no work is the placeholder it was');
  }

  // ── 7. A marker the page does not fill (a second one; one inside a box): the page's one list answers for it ──
  {
    const second = render(article(`Text <cite @birch>.\n\n<bibliography />\n\n<bibliography type=full />\n\n${library('ash', 'birch')}`));
    assert.deepEqual(second.lists[0], ['birch'], 'the first marker is the list');
    const boxed = render(article(`Text <cite @birch>.\n\n<aside>\n<bibliography type=full />\n</aside>\n\n${library('ash', 'birch')}`));
    assert.deepEqual([...boxed.lists.at(-1)].sort(), ['ash', 'birch'], 'the list the page adds holds the works its author asked for');
    console.log('PASS: #155 — a request for every work in a marker the page does not fill is kept by the list it adds');
  }

  // ── 8. A type there is none of yet: the cited works, and a message ──
  for (const type of ['hybrid', 'everything']) {
    const { lists, page, messages } = render(article(`Text <cite @birch>.\n\n<bibliography type=${type} />\n\n${library('ash', 'birch')}`));
    assert.deepEqual(lists, [['birch']]);
    assert.ok(!page.includes('data-bibliography-type'), 'the page does not claim a type it does not show');
    assert.ok(messages.some((m) => m.startsWith('bibliography:') && m.includes(type)), `said: ${type}`);
  }
  {
    const { lists, messages } = render(article(`Text <cite @birch>.\n\n<bibliography type=cited-only />\n\n${library('ash', 'birch')}`));
    assert.deepEqual([lists, messages], [[['birch']], []]);
  }
  console.log('PASS: #155 — `type=hybrid`, which is planned, and a type that is none list the cited works and say so; `cited-only` is the default by name');
}
