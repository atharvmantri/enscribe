// Shipped-imports check (#710): every package a shipped file loads is one the package itself lists.
//
// WHY: npm puts a package's dependencies, and their dependencies, where every file can find them, so a
// file can load a package its own package.json never names and work anyway, until the package that
// happened to bring it stops needing it. An installer that gives each package only what it lists (pnpm,
// Yarn's strict mode) leaves it out, and the program stops on the file that loads it. `vfile` was loaded
// that way by both the command and the library (found by the 0.5.0 release rehearsal, 2026-12-14).
//
// WHAT IT READS: for each published package under packages/ (`private` ones are skipped), the files its
// `files` list ships, `!` entries left out as npm leaves them out. Only code files; comments are taken out
// first, so a type comment (`import('mdast').Root`) is not a load. Every bare name must be a Node builtin,
// the package itself, or listed in `dependencies`, `peerDependencies` or `optionalDependencies`.
//
// NOT READ: `dist/`. The build (packages/enscribe/tsup.config.js) leaves the packages the manifest lists
// as imports and bundles every other one, so a built file can only import listed packages; and it exists
// only after a build, which this check does not need.
//
// Wired into the root `test` script and CI (`npm run check:shipped-imports`); plain Node, no
// dependencies, quiet on success, as the other root checks.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importSpecifiers, lineOf, stripComments } from './lib/import-scan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CODE = /\.(?:js|mjs|cjs)$/;
const BUILT = new Set(['dist']);

/** The code files a package ships: its `files` list, folders read whole, `!` entries left out. */
function shippedCode(packageDir, files, problems) {
  const shipped = new Set();
  const leftOut = new Set();
  const add = (abs, into) => {
    if (statSync(abs).isDirectory()) for (const name of readdirSync(abs)) add(join(abs, name), into);
    else if (CODE.test(abs)) into.add(abs);
  };
  for (const entry of files) {
    const path = entry.replace(/^!/, '');
    if (BUILT.has(path.split('/')[0])) continue;
    const abs = join(packageDir, path);
    // An entry that names nothing would make this check read less than is shipped and pass: say it.
    if (!existsSync(abs)) { problems.push(`its "files" list names '${entry}', which is not there`); continue; }
    add(abs, entry.startsWith('!') ? leftOut : shipped);
  }
  return [...shipped].filter((abs) => !leftOut.has(abs)).sort();
}

/**
 * The package a bare import name belongs to (`@scope/name/sub` → `@scope/name`, `name/sub` → `name`), or
 * null for a name npm would refuse: the scanner also reads the insides of strings, and this repository's
 * page templates and vocabulary notes hold words that look like an import (`import('${editorHref}')`).
 * A name built at run time is not seen here at all.
 */
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
const packageOf = (spec) => {
  const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
  return NPM_NAME.test(name) ? name : null;
};

const failures = [];
for (const name of readdirSync(join(ROOT, 'packages')).sort()) {
  const packageDir = join(ROOT, 'packages', name);
  const manifestPath = join(packageDir, 'package.json');
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.private) continue;
  const problems = [];
  // With no list, npm ships the whole folder, tests and all; that is not how these packages ship.
  if (!Array.isArray(manifest.files)) problems.push('it has no "files" list, so it would ship everything');
  const listed = new Set(['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap((field) => Object.keys(manifest[field] ?? {})));
  for (const abs of shippedCode(packageDir, manifest.files ?? [], problems)) {
    const content = stripComments(readFileSync(abs, 'utf8'));
    for (const { index, spec } of importSpecifiers(content)) {
      if (/^[./#]/.test(spec) || isBuiltin(spec)) continue;
      const wanted = packageOf(spec);
      if (wanted === null || wanted === manifest.name || listed.has(wanted)) continue;
      const file = relative(ROOT, abs).split(sep).join('/');
      problems.push(`${file}:${lineOf(content, index)} loads '${spec}', and ${manifest.name} does not list '${wanted}'`);
    }
  }
  if (problems.length > 0) failures.push({ package: manifest.name, problems });
}

if (failures.length > 0) {
  console.error('');
  console.error('[shipped-imports] a shipped file loads a package its own package does not list:');
  console.error('');
  for (const { package: pkg, problems } of failures) {
    console.error(`  ${pkg}`);
    for (const p of problems) console.error(`    ${p}`);
  }
  console.error('');
  console.error('  npm installs it anyway when another package needs it, so it works here; an installer that');
  console.error('  gives each package only what it lists leaves it out, and the program stops. Add it to');
  console.error('  "dependencies" in that package.json by hand, at the version in node_modules, then run');
  console.error('  `npm install`. A file that is only the input of a build is left out of "files" with a `!` entry.');
  console.error('');
  process.exit(1);
}

// Quiet success — mirrors check-boundary / check-docs-fresh.
