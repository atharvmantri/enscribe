// Section-number placement: the rule, over every rendered fixture (#497).
//
// With `<config number-sections>` the numbering pass numbers each OUTLINE CONTAINER
// (section / sub-section / sub-sub-section / book-part), and the render shows that
// number ONCE: a <section-number> at the start of the container's own title, inside
// the title's heading (render-quality.md RQ-DOC-M4; the `html_output` notes of
// section-title.md / book-part-title.md; interpreter.md §"Section numbering").
//
// THE RULE, in two halves:
//   1. Every <section-number> in the output is inside the heading of an outline
//      title, and that title is its container's OWN title. "The heading" is the
//      native <hN> wrap of a section-title / sub-section-title /
//      sub-sub-section-title / book-part-title, or the title element itself when
//      the wrap is off (<config heading-tags=false>).
//   2. A numbered container that has a title holds exactly one <section-number>
//      (counting the container's own content, not that of containers nested in it).
//
// It states the rule, not an instance: it is not a regex for one fixture's markup.
// It re-renders EVERY rendered-document fixture through the shared
// renderAllFixtures() core (the same generate-and-check path as
// validity-html.test.js), so it holds for articles, books, assembled masters and
// the separate-pages book alike, and a fixture added later is covered with no edit
// here. Two shapes no fixture holds are rendered inline: the unwrapped heading, and
// a numbered chapter with no title (#506).
//
// WHY IT EXISTS: from #57 until #497 the number was printed twice, once as a direct
// child of the container and once in the title, and every golden held both copies,
// so every snapshot test passed with the bug in it. A snapshot records what the
// output IS; this records what it must BE.

import assert from 'node:assert/strict';
import { fromHtml } from 'hast-util-from-html';
import { renderAllFixtures } from './render-fixtures.js';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { NAV_ITEM_TAGNAMES } from '../src/interpreter/lib/section-kinds.js';
import { VOCABULARY } from '@enscribejs/ehtml';

// The outline containers and their title elements, from the single source of the
// section family (+ book-part). Derived, not re-listed.
const CONTAINERS = new Set(NAV_ITEM_TAGNAMES);
const titleTagOf = (containerTag) => `${containerTag}-title`;
const OUTLINE_TITLES = new Set(NAV_ITEM_TAGNAMES.map(titleTagOf));
const NATIVE_HEADING = /^h[1-6]$/;

const isEl = (n, tag) => n?.type === 'element' && (tag === undefined || n.tagName === tag);
const textOf = (n) => (n.type === 'text' ? n.value : (n.children ?? []).map(textOf).join(''));
const show = (el) => `<section-number>${textOf(el)}</section-number>`;

/**
 * Check one rendered document against the rule.
 *
 * @param {string} html
 * @returns {{ violations: string[], numbered: Map<string, number> }} `numbered` counts
 *   the numbered containers seen, by container tagname.
 */
export function checkSectionNumberPlacement(html) {
  const violations = [];
  // container element → the <section-number> elements that belong to IT (not to a
  // container nested inside it).
  const own = new Map();

  (function walk(node, ancestors) {
    if (isEl(node) && CONTAINERS.has(node.tagName)) own.set(node, []);

    if (isEl(node, 'section-number')) {
      const parent = ancestors[ancestors.length - 1];
      const container = [...ancestors].reverse().find((a) => isEl(a) && CONTAINERS.has(a.tagName)) ?? null;
      if (container) own.get(container).push(node);

      // Half 1a: inside the heading of an outline title.
      const wrapped = isEl(parent) && NATIVE_HEADING.test(parent.tagName);
      const title = wrapped ? ancestors[ancestors.length - 2] : parent;
      if (!isEl(title) || !OUTLINE_TITLES.has(title.tagName)) {
        violations.push(
          `${show(node)} is a child of <${parent?.tagName ?? '#root'}>; ` +
          'it must be inside the heading of an outline title',
        );
      } else {
        // Half 1b: that title is the container's own. A section's title is its direct
        // child; a book-part's sits inside the book-part's title block (the page's element for its <meta>, #878).
        const holder = ancestors[ancestors.length - (wrapped ? 3 : 2)];
        const titleHome = isEl(holder, VOCABULARY.meta.html_output.element) ? ancestors[ancestors.length - (wrapped ? 4 : 3)] : holder;
        if (titleHome !== container || title.tagName !== titleTagOf(container?.tagName)) {
          violations.push(
            `${show(node)} is in <${title.tagName}>, which is not the own title of ` +
            `its container <${container?.tagName ?? 'none'}>`,
          );
        }
      }
    }

    for (const child of node.children ?? []) walk(child, [...ancestors, node]);
  })(fromHtml(html), []);

  // Half 2: a numbered container holds exactly one. (A container's title is where its
  // number lives, so "numbered" in the output means "has a <section-number> of its own".)
  const numbered = new Map();
  for (const [container, numbers] of own) {
    if (numbers.length === 0) continue;
    numbered.set(container.tagName, (numbered.get(container.tagName) ?? 0) + 1);
    if (numbers.length !== 1) {
      violations.push(
        `<${container.tagName}> holds ${numbers.length} <section-number> elements ` +
        `(${numbers.map(textOf).join(', ')}); a numbered container holds exactly one`,
      );
    }
  }
  return { violations, numbered };
}

// Shapes no fixture holds, rendered through the same pipeline.
const INLINE_CASES = [
  // The heading wrap off: the number is a direct child of the title element.
  ['inline: heading-tags=false',
    '<config number-sections heading-tags=false />\n\n# Alpha\n\nText.\n\n## Beta\n\nMore.\n'],
  // A numbered chapter with no title (#506): it has an empty title element, and its number
  // sits in that title's heading, as every other numbered container's does.
  ['inline: untitled numbered chapter (#506)',
    '<meta type=book title="B">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:untitled />\n\n' +
    'Body.\n\n<section | Named section>\n\nText.\n\n<chapter | Named chapter>\n\nText.\n'],
];

export async function run() {
  const docs = renderAllFixtures().map(({ relPath, html }) => [relPath, html]);
  const fixtureCount = docs.length;
  for (const [name, source] of INLINE_CASES) {
    docs.push([name, String(buildEnscribePipeline({}).processSync(source))]);
  }

  const failures = [];
  const numbered = new Map();
  for (const [name, html] of docs) {
    const res = checkSectionNumberPlacement(html);
    for (const v of res.violations) failures.push(`${name}: ${v}`);
    for (const [tag, n] of res.numbered) numbered.set(tag, (numbered.get(tag) ?? 0) + n);
  }

  assert.equal(failures.length, 0,
    `section-number placement: ${failures.length} violation(s) of "one <section-number> per numbered ` +
    `container, inside its title's heading":\n  ${failures.join('\n  ')}`);

  // Not vacuous: the corpus must actually exercise every container kind, numbered.
  // (If numbering stopped emitting, or the numbered fixtures were removed, the rule
  // above would pass on nothing.)
  for (const tag of CONTAINERS) {
    assert.ok((numbered.get(tag) ?? 0) > 0,
      `section-number placement: no numbered <${tag}> in any rendered fixture — the rule is untested for it`);
  }

  const tally = [...CONTAINERS].map((t) => `${t} ${numbered.get(t)}`).join(', ');
  console.log(`PASS: section-number placement — ${fixtureCount} rendered fixtures + ${INLINE_CASES.length} inline; ` +
    `every numbered container holds exactly one <section-number>, inside its own title's heading (${tally})`);
}
