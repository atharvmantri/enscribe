// What a document written in HTML loads from dist/, beside the engine (notes/specs/ehtml-spelling.md, "Loading the
// library"): Enscribe's stylesheet and the small file that loads the engine. Each is copied from its one source as it
// stands, so dist/ holds no second version of either. The bundler calls this after each build of the engine
// (tsup.config.js, onSuccess), in `build:lib`, `build:lib:watch` and `prepare` alike.

import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  ['src/interpreter/assets/default.css', 'default.css'],
  ['src/elements/enscribe-elements.js', 'enscribe-elements.js'],
];

/** Copy each file into dist/, beside the engine. */
export function copyDistFiles() {
  mkdirSync(join(PKG, 'dist'), { recursive: true });
  for (const [source, name] of FILES) copyFileSync(join(PKG, source), join(PKG, 'dist', name));
}
