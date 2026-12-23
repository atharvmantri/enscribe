// After the bundler, the build puts beside the engine in dist/ what a document written in HTML loads
// (notes/specs/ehtml-spelling.md, "Loading the library"): Enscribe's stylesheet and the small file that loads the
// engine. Each is copied from its one source as it stands, so dist/ holds no second version of either.
//
//   npm run build:lib      # tsup, then this file

import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  ['src/interpreter/assets/default.css', 'default.css'],
  ['src/elements/enscribe-elements.js', 'enscribe-elements.js'],
];

mkdirSync(join(PKG, 'dist'), { recursive: true });
for (const [source, name] of FILES) copyFileSync(join(PKG, source), join(PKG, 'dist', name));
console.log(`copy-dist-files: ${FILES.map(([, name]) => `dist/${name}`).join(', ')}`);
