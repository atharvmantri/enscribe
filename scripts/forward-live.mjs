// The docs site's old addresses (#719). Until 0.6.0 the site had a second, live copy of itself under /live/, where its
// pages could be edited. Each page now has its own editor, so /live/ is one small page that sends a reader on:
//
//   /live/                              → /
//   /live/?page=design                  → /about/design/
//   /live/?page=try-it&edit             → /try-it/?edit
//   /live/?page=ehtml&chapter=aside#x   → /usage/ehtml/aside.html#x
//   a page the site does not have       → /
//
// Run after the site is built (`npm run build:site-all`): the addresses are the ones the build wrote for its editors.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The address an old one leads to, from /live/. A function of its own text: it runs in the page. */
export function forward(addresses, search, hash) {
  const query = new URLSearchParams(search);
  const address = Object.prototype.hasOwnProperty.call(addresses, query.get('page')) ? addresses[query.get('page')] : null;
  if (address == null) return '../';
  const chapter = query.get('chapter');
  return `../${address}${chapter ? `${encodeURIComponent(chapter)}.html` : ''}${query.has('edit') ? '?edit' : ''}${hash}`;
}

export function forwardingPage(addresses) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="robots" content="noindex">
<title>Enscribe</title>
<script>location.replace((${forward.toString()})(${JSON.stringify(addresses).replace(/</g, '\\u003c')}, location.search, location.hash));</script>
</head>
<body><p>This page has moved. <a href="../">Go to the site</a>.</p></body>
</html>
`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const site = join(dirname(fileURLToPath(import.meta.url)), '..', 'site');
  const { pages } = JSON.parse(readFileSync(join(site, 'enscribe-references.json'), 'utf8'));
  mkdirSync(join(site, 'live'), { recursive: true });
  writeFileSync(join(site, 'live', 'index.html'), forwardingPage(Object.fromEntries(Object.entries(pages).map(([slug, { address }]) => [slug, address]))), 'utf8');
  console.log('Wrote site/live/index.html, which forwards the old addresses of the live copy');
}
