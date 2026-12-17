// The README's words (#829; notes/specs/documentation.md, "The README's words").
//
// The repository's README and the docs site's home page say the same words, written once, in the home page
// (docs-source/home/index.emd). `npm run docs:gen` writes them into README.md between two marked lines, in
// GitHub's Markdown; the freshness guard (docs:check) fails when the README is not what the home page makes.
// Everything outside the marked lines is the README's own, written by hand.
//
// What is carried: the home page's body — headings one level down (the README's own heading is its logo),
// paragraphs, lists, emphasis, code, links — with each note as a footnote, numbered in order, its text at the
// end of the marked part. A link to a page of the site is a reference link, and the marked part ends with one
// definition for each page of the site: its address on the published site, the address the docs build is
// given (--site-url) followed by the page's path, found by the site build's own rule (pageAddresses). The
// README's hand-written parts link to the site's pages through the same definitions, so the site's address is
// written in one place. A picture whose description is empty is decoration and is not carried. Anything else
// makes the generator fail, naming it: a new kind of content on the home page is a decision about the README.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { pageSlugOf } from '@enscribejs/enscribe/interpreter/handlers/a';
import { toMarkdown } from 'mdast-util-to-markdown';
import { gfmToMarkdown } from 'mdast-util-gfm';
import { pageAddresses } from '../packages/cli/src/static-website.js';

export const README_BEGIN = '<!-- BEGIN made from the home page, docs-source/home/index.emd, by npm run docs:gen. Edit the words there, not here: this part is written again from the home page, and an edit made here is lost. -->';
export const README_END = '<!-- END made from the home page -->';
const PAGES_NOTE = "<!-- The site's pages, for links in the words above and in the rest of this file: write [words][page name]. Their addresses are made from the address the docs build is given (--site-url, in the root package.json's build:site script). -->";

// A heading is a section's title, one level down: the README's own heading is its logo.
const HEADING_DEPTH = { section: 2, 'sub-section': 3, 'sub-sub-section': 4 };
const EMPHASIS = { i: 'emphasis', em: 'emphasis', b: 'strong', strong: 'strong' };

const nameOf = (n) => (n?.type === 'enscribeTag' ? `<${n.tagname}>` : `a ${n?.type ?? 'node'}`);
function refuse(what) {
  throw new Error(`[docs-gen] The README's words: the home page (docs-source/home/index.emd) holds ${what}, which the README does not carry. Write it another way on the home page, or teach docs-gen/readme-words.mjs to carry it (notes/specs/documentation.md, "The README's words").`);
}

/**
 * The README's marked part, made from the home page.
 *
 * @param {{ homeSource: string, pages: Array<{ slug: string, path: string }>, siteUrl: string }} o
 *   `pages`: every page of the site, in the menu's order, with its path ('' for the home page) — pageAddresses.
 *   `siteUrl`: the site's address, ending in `/` — siteUrlOfBuild.
 * @returns {string} GitHub Markdown, ending in a newline
 */
export function readmeWords({ homeSource, pages, siteUrl }) {
  const addressOf = new Map(pages.map((p) => [p.slug, `${siteUrl}${p.path ? `${p.path}/` : ''}`]));
  const notes = [];
  let inNote = false;

  function inline(nodes) {
    return (nodes ?? []).flatMap((n) => {
      if (n.type === 'text') return [{ type: 'text', value: n.value }];
      if (n.type === 'enscribeTag') {
        if (EMPHASIS[n.tagname]) return [{ type: EMPHASIS[n.tagname], children: inline(n.content) }];
        if (n.tagname === 'inline-code') return [{ type: 'inlineCode', value: String(n.content ?? '') }];
        if (n.tagname === 'a') return [link(n)];
        if (n.tagname === 'note' && !inNote) {
          notes.push(n);
          const id = String(notes.length);
          return [{ type: 'footnoteReference', identifier: id, label: id }];
        }
      }
      return refuse(inNote && n.tagname === 'note' ? 'a note inside a note' : nameOf(n));
    });
  }

  function link(n) {
    const words = inline(n.content);
    const href = n.kwargs?.href;
    if (words.length === 0) refuse(`a link with no words (to ${href ?? 'nowhere'}): give it its words`);
    const slug = pageSlugOf(href);
    if (slug == null) return { type: 'link', url: String(href ?? ''), title: null, children: words };
    if (!addressOf.has(slug)) refuse(`a link to "${slug}", which names no page of the site`);
    return { type: 'linkReference', identifier: slug, label: slug, referenceType: 'full', children: words };
  }

  function block(n) {
    if (n.type === 'paragraph') return [{ type: 'paragraph', children: inline(n.children) }];
    if (n.type === 'list') {
      return [{
        type: 'list', ordered: n.ordered, start: n.start, spread: n.spread,
        children: n.children.map((li) => ({ type: 'listItem', spread: li.spread, checked: li.checked ?? null, children: li.children.flatMap(block) })),
      }];
    }
    if (n.type === 'enscribeTag') {
      if (n.tagname === 'meta' || n.tagname === 'config') return [];   // the page's head and settings: not words
      if (n.tagname in HEADING_DEPTH) {
        const content = n.content ?? [];
        if (content.length !== 1 || content[0].type !== 'paragraph') refuse(`a ${nameOf(n)} written in its long form`);
        return [{ type: 'heading', depth: HEADING_DEPTH[n.tagname], children: inline(content[0].children) }];
      }
      if (n.tagname === 'fig') {
        // HTML's own rule: a picture whose description is empty is decoration, and a screen reader skips it too.
        if (n.kwargs?.alt === '' && (n.content == null || n.content.length === 0)) return [];
        refuse('a picture with words (a description or a caption), which is not decoration');
      }
    }
    return refuse(nameOf(n));
  }

  const body = liftToCanonicalMdast(homeSource).children.flatMap(block);
  inNote = true;
  const footnotes = notes.map((n, i) => ({
    type: 'footnoteDefinition', identifier: String(i + 1), label: String(i + 1),
    children: (n.content ?? []).flatMap((c) => (c.type === 'paragraph' || c.type === 'list' ? block(c) : [{ type: 'paragraph', children: inline([c]) }])),
  }));
  const definitions = [...addressOf].map(([slug, url]) => ({ type: 'definition', identifier: slug, label: slug, url, title: null }));
  const root = { type: 'root', children: [...body, ...footnotes, { type: 'html', value: PAGES_NOTE }, ...definitions] };
  return toMarkdown(root, { extensions: [gfmToMarkdown()], bullet: '*', emphasis: '*', strong: '*' });
}

/**
 * The site's address: the one the docs build is given, `--site-url` in the root `build:site` script — the one
 * place it is written (#829). Ends in `/`.
 * @param {string} packageJson - the root package.json's text
 */
export function siteUrlOfBuild(packageJson) {
  const script = JSON.parse(packageJson).scripts?.['build:site'] ?? '';
  const m = script.match(/--site-url(?:=|\s+)(\S+)/);
  if (!m) throw new Error('[docs-gen] The README\'s words: the root build:site script gives the docs build no --site-url, so the README\'s links to the site have no address');
  return m[1].endsWith('/') ? m[1] : `${m[1]}/`;
}

/** The README with `words` between its marked lines; fails when it has none. */
export function spliceReadme(readme, words) {
  const b = readme.indexOf(README_BEGIN);
  const e = readme.indexOf(README_END);
  if (b === -1 || e === -1 || e < b) throw new Error(`[docs-gen] README.md has no marked lines for the home page's words (${README_BEGIN} … ${README_END})`);
  return `${readme.slice(0, b)}${README_BEGIN}\n\n${words}\n${readme.slice(e)}`;
}

/** What stands between the README's marked lines ('' when it has none). */
export function readmeRegion(readme) {
  const b = readme.indexOf(README_BEGIN);
  const e = readme.indexOf(README_END);
  if (b === -1 || e === -1 || e < b) return '';
  return readme.slice(b + README_BEGIN.length, e).replace(/^\n\n/, '').replace(/\n$/, '');
}

/** The repository's README as `npm run docs:gen` writes it: the home page's words between its marked lines. */
export function readmeOfRepository(root) {
  const docs = join(root, 'docs-source');
  const words = readmeWords({
    homeSource: readFileSync(join(docs, 'home', 'index.emd'), 'utf8'),
    pages: pageAddresses({ masterSource: readFileSync(join(docs, 'index.emd'), 'utf8'), masterDir: docs }),
    siteUrl: siteUrlOfBuild(readFileSync(join(root, 'package.json'), 'utf8')),
  });
  return spliceReadme(readFileSync(join(root, 'README.md'), 'utf8'), words);
}
