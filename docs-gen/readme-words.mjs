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
// written in one place; each label they use must name a page. An address relative to the home page is made whole
// against the home page's address on the site, as the one-file copy of a page does (#824). A note inside a link's
// words stands after the link, where the site shows it. A picture whose description is empty is decoration and is
// not carried. Anything else — another form, or an id, a class or an attribute the README cannot carry — makes the
// generator fail, naming it: a new kind of content on the home page is a decision about the README.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { pagePlaceOf } from '@enscribejs/enscribe/interpreter/handlers/a';
import { toMarkdown } from 'mdast-util-to-markdown';
import { gfmToMarkdown } from 'mdast-util-gfm';
import { pageAddresses } from '../packages/cli/src/static-website.js';
import { siteAddress } from '../packages/cli/src/cli.js';

export const README_BEGIN = '<!-- BEGIN made from the home page, docs-source/home/index.emd, by npm run docs:gen. Edit the words there, not here: this part is written again from the home page, and an edit made here is lost. -->';
export const README_END = '<!-- END made from the home page -->';
const PAGES_NOTE = "<!-- The site's pages, for links in the words above and in the rest of this file: write [words][page name]. Their addresses are made from the address the docs build is given (--site-url, in the root package.json's build:site script). -->";

// A heading is a section's title, one level down: the README's own heading is its logo.
const HEADING_DEPTH = { section: 2, 'sub-section': 3, 'sub-sub-section': 4 };
const EMPHASIS = { i: 'emphasis', em: 'emphasis', b: 'strong', strong: 'strong' };

const nameOf = (n) => (n?.type === 'enscribeTag' ? `<${n.tagname}>` : `a ${n?.type ?? 'node'}`);
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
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
  const homeAddress = siteUrl;   // the home page stands at the site's address (its path is '')
  const notes = [];
  let inNote = false;

  // The README carries a tag's words and, for a link, its address: an id, a class, a flag or another attribute
  // would be lost, so it is refused, named.
  function bare(n, carried = []) {
    const lost = [
      ...(n.id ? [`the id #${n.id}`] : []),
      ...(n.classes ?? []).map((c) => `the class .${c}`),
      ...Object.keys(n.booleans ?? {}).map((b) => `the flag ${b}`),
      ...Object.keys(n.kwargs ?? {}).filter((k) => !carried.includes(k)).map((k) => `the attribute ${k}=`),
      ...((n.positional ?? []).length ? [`the words ${n.positional.join(' ')} before its |`] : []),
    ];
    if (lost.length) refuse(`a ${nameOf(n)} with ${lost.join(', ')}`);
  }

  function inline(nodes) {
    return (nodes ?? []).flatMap((n) => {
      if (n.type === 'text') return [{ type: 'text', value: n.value }];
      if (n.type === 'enscribeTag') {
        if (EMPHASIS[n.tagname]) { bare(n); return [{ type: EMPHASIS[n.tagname], children: inline(n.content) }]; }
        if (n.tagname === 'inline-code') { bare(n); return [{ type: 'inlineCode', value: String(n.content ?? '') }]; }
        if (n.tagname === 'a') return link(n);
        if (n.tagname === 'note' && !inNote) {
          bare(n);
          notes.push(n);
          const id = String(notes.length);
          return [{ type: 'footnoteReference', identifier: id, label: id }];
        }
      }
      return refuse(inNote && n.tagname === 'note' ? 'a note inside a note' : nameOf(n));
    });
  }

  // A link: to a page of the site, a reference link; to a place on a page of the site (`<a page#place>`), the page's
  // address on the site with the place after it, which a reference link cannot carry; to an address with a scheme, as
  // written; to an address relative to the home page, that address made whole against the home page's on the site. A note in its words
  // stands after it, where the site shows it (idioms.md), since GitHub does not take a footnote inside a link.
  function link(n) {
    const href = n.kwargs?.href;
    if (typeof href !== 'string' || href === '') refuse(`a link with no address${n.id ? ` (#${n.id} is its id)` : ''}`);
    bare(n, ['href']);
    const all = inline(n.content);
    const words = all.filter((w) => w.type !== 'footnoteReference');
    const after = all.filter((w) => w.type === 'footnoteReference');
    if (words.length === 0) refuse(`a link with no words (to ${href}): give it its words`);
    const target = pagePlaceOf(href);
    const slug = target?.slug ?? null;
    if (slug != null && !addressOf.has(slug)) refuse(`a link to "${slug}", which names no page of the site`);
    const node = slug == null
      ? { type: 'link', url: HAS_SCHEME.test(href) ? href : new URL(href, homeAddress).href, title: null, children: words }
      : target.place == null
        ? { type: 'linkReference', identifier: slug, label: slug, referenceType: 'full', children: words }
        : { type: 'link', url: `${addressOf.get(slug)}#${target.place}`, title: null, children: words };
    return [node, ...after];
  }

  function block(n) {
    if (n.type === 'paragraph') return [{ type: 'paragraph', children: inline(n.children) }];
    // A list: the `<list>` tag holding `<li>` tags, in every spelling (lists.md, "One shape"; #484), written as
    // GitHub's list. An item's run of words is its one paragraph; an item of more keeps its paragraphs.
    if (n.type === 'enscribeTag' && n.tagname === 'list') {
      const ordered = n.booleans?.ordered === true;
      bare({ ...n, booleans: {} }, ordered ? ['start'] : []);
      return [{
        type: 'list', ordered, start: ordered ? Number(n.kwargs?.start ?? 1) : null, spread: false,
        children: (n.content ?? []).filter((li) => li.tagname === 'li').map((li) => {
          bare(li);
          const blocks = [];
          for (const c of li.content ?? []) {
            const words = c.type !== 'paragraph' && !(c.type === 'enscribeTag' && c.tagname === 'list');
            if (words && blocks.at(-1)?.words) blocks.at(-1).children.push(c);
            else blocks.push(words ? { type: 'paragraph', words: true, children: [c] } : c);
          }
          const children = blocks.flatMap((b) => (b.words ? [{ type: 'paragraph', children: inline(b.children) }] : block(b)));
          return { type: 'listItem', spread: children.filter((c) => c.type === 'paragraph').length > 1, checked: null, children };
        }),
      }];
    }
    if (n.type === 'enscribeTag') {
      if (n.tagname === 'meta' || n.tagname === 'config') return [];   // the page's head and settings: not words
      if (n.tagname in HEADING_DEPTH) {
        bare(n);
        // Its title: one paragraph (a Markdown heading), or the words of the pipe form (`<section | Why>`).
        const content = n.content ?? [];
        const title = content.length === 1 && content[0].type === 'paragraph' ? content[0].children
          : content.every((c) => c.type === 'text' || c.type === 'enscribeTag') ? content : null;
        if (title == null) refuse(`a ${nameOf(n)} written in its long form, with a body`);
        return [{ type: 'heading', depth: HEADING_DEPTH[n.tagname], children: inline(title) }];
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
    children: (n.content ?? []).flatMap((c) => (c.type === 'paragraph' || (c.type === 'enscribeTag' && c.tagname === 'list') ? block(c) : [{ type: 'paragraph', children: inline([c]) }])),
  }));
  const definitions = [...addressOf].map(([slug, url]) => ({ type: 'definition', identifier: slug, label: slug, url, title: null }));
  const root = { type: 'root', children: [...body, ...footnotes, { type: 'html', value: PAGES_NOTE }, ...definitions] };
  return toMarkdown(root, { extensions: [gfmToMarkdown()], bullet: '*', emphasis: '*', strong: '*' });
}

/**
 * The site's address: the one the docs build is given, `--site-url` in the root `build:site` script — the place
 * the README's links take it from (#829) — read as the command reads it (`--site-url <address>`, through its
 * siteAddress).
 * Ends in `/`.
 * @param {string} packageJson - the root package.json's text
 */
export function siteUrlOfBuild(packageJson) {
  const script = JSON.parse(packageJson).scripts?.['build:site'] ?? '';
  const m = script.match(/--site-url\s+(\S+)/);
  if (!m) throw new Error('[docs-gen] The README\'s words: the root build:site script gives the docs build no --site-url, so the README\'s links to the site have no address');
  return siteAddress(m[1]);
}

/**
 * Every reference label the README uses (`[words][label]`) has its definition: a hand-written part of the README
 * that links to a page by a name no page has would show its brackets on GitHub. Fails, naming the label.
 * @param {string} readme
 */
export function checkReferenceLabels(readme) {
  readme = readme.replace(/<!--[\s\S]*?-->/g, '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');   // comments and code are not links
  const defined = new Set([...readme.matchAll(/^\[([^\]^][^\]]*)\]:\s/gm)].map((m) => m[1].toLowerCase()));
  const missing = [...new Set([...readme.matchAll(/\]\[([^\]\n]+)\]/g)].map((m) => m[1]))].filter((l) => !defined.has(l.toLowerCase()));
  if (missing.length) throw new Error(`[docs-gen] README.md links to ${missing.map((l) => `[…][${l}]`).join(', ')}, which names no page of the site: a link to a page is written [words][the page's name], and the marked part defines one for each page`);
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
  const readme = spliceReadme(readFileSync(join(root, 'README.md'), 'utf8'), words);
  checkReferenceLabels(readme);
  return readme;
}
