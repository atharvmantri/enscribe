// Every place that holds the version, or the Node floor, follows the one that sets it: `version` and `engines.node`
// in the root package.json (CONTRIBUTING.md, "Versions").
//
// A release's version is set with `npm version <x.y.z>` at the repository root. npm writes it into the root
// package.json and then runs the root's `version` script, which is this file. It writes the version into:
//   - `version` in each package under packages/;
//   - what those packages ask for of each other, as the exact version (no `^`): they are published together,
//     and an install must never mix two versions (#730);
//   - the engine's web address (SINGLE_FILE_CDN_ROOT, packages/enscribe/src/shell/emit-shell.js): a one-file
//     page built without its engine inside loads the engine from there;
//   - CITATION.cff (`version` only: the release date is the day's, set by hand);
//   - the library's web address on the docs page "Writing in HTML" (docs-source/html-documents/index.emd);
//   - the lock file, by npm itself.
// And it writes the Node floor (#738) into:
//   - `engines.node` in each package under packages/;
//   - each "Node.js <floor> or later" of the README and of the page "Bring your own document", as words: `>=22.12` is
//     "Node.js 22.12 or later";
//   - `node-version` of the two workflows that test and build the site, so that what is promised is what is tried.
//
// Usage:
//   npm version <x.y.z>                        # set a version everywhere
//   npm run version                            # make every place follow the version as it is
//   node scripts/follow-version.mjs --check    # fail, naming each place that does not follow (check:versions)

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = process.argv.includes('--check');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const { version, workspaces, engines } = JSON.parse(read('package.json'));
const floor = engines?.node;
if (!/^>=\d+(\.\d+){0,2}$/.test(floor ?? '')) throw new Error(`follow-version: the root package.json states the Node floor as engines.node, ">=<version>" (got ${JSON.stringify(floor)})`);
const floorInWords = floor.slice(2);
if (workspaces?.length !== 1 || workspaces[0] !== 'packages/*') throw new Error('follow-version: the workspaces are no longer packages/*; say here where the packages are');
const OURS = /^@enscribejs\//;
const ASKS = ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies'];

const behind = [];
/** Put `value` (the version, unless named) at each place in `path` that `pattern` finds (its groups: before, the value, after). */
function follow(path, pattern, what, value = version) {
  const text = read(path);
  const found = [...text.matchAll(pattern)];
  if (found.length === 0) throw new Error(`follow-version: ${path} no longer holds ${what} where this script looks for it`);
  for (const m of found) if (m[2] !== value) behind.push(`${path}: ${what} is ${m[2]}`);
  if (!CHECK) writeFileSync(join(ROOT, path), text.replace(pattern, (_, before, __, after) => `${before}${value}${after}`));
}

const packages = readdirSync(join(ROOT, 'packages')).map((name) => `packages/${name}/package.json`).filter((path) => existsSync(join(ROOT, path)));
for (const path of packages) {
  const manifest = JSON.parse(read(path));
  follow(path, /^(  "version": ")([^"]*)(")/gm, 'its version');
  follow(path, /("engines": \{\s*"node": ")([^"]*)(")/g, 'the Node it asks for', floor);
  for (const name of ASKS.flatMap((field) => Object.keys(manifest[field] ?? {})).filter((n) => OURS.test(n))) {
    follow(path, new RegExp(`("${name}": ")([^"]*)(")`, 'g'), `the version it asks of ${name}`);
  }
}
follow('packages/enscribe/src/shell/emit-shell.js', /(\/npm\/@enscribejs\/enscribe@)([^/']*)(\/')/g, "the engine's web address");
follow('CITATION.cff', /^(version: )(.*)()$/gm, 'the version to cite');
// The library's web address on the docs page for a document written in HTML: an author pastes its two lines
// (ehtml-spelling.md, "Loading the library"), so no one types the version there by hand.
follow('docs-source/html-documents/index.emd', /(\/npm\/@enscribejs\/enscribe@)([^/]*)(\/dist\/)/g, "the library's web address on the docs page Writing in HTML");
for (const path of ['README.md', 'docs-source/bring-your-document/index.emd']) follow(path, /(Node\.js )(\d+(?:\.\d+)*)( or later)/g, 'the Node it asks for', floorInWords);
for (const path of ['.github/workflows/test.yml', '.github/workflows/static.yml']) follow(path, /^(\s*node-version:\s*)(\S+)()$/gm, 'the Node it runs on, quoted (YAML would read 22.10 as 22.1)', `'${floorInWords}'`);

// The lock file repeats each package's version and what it asks for. npm writes it, from the files above.
if (!CHECK) {
  const npm = spawnSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (npm.status !== 0) { console.error('follow-version: npm could not write the lock file; run `npm install --package-lock-only`'); process.exit(1); }
}
const lock = JSON.parse(read('package-lock.json')).packages;
for (const [path, entry] of [['', lock['']], ...packages.map((p) => [p, lock[dirname(p)]])]) {
  const wrong = [entry?.version, ...ASKS.flatMap((field) => Object.entries(entry?.[field] ?? {})).filter(([n]) => OURS.test(n)).map(([, v]) => v)].filter((v) => v !== version);
  if (wrong.length > 0) behind.push(`package-lock.json, ${path || 'the root'}: ${wrong.join(', ')}`);
}

if (CHECK && behind.length > 0) {
  console.error(`\n[versions] the version is ${version} and the Node floor ${floor} (package.json), and these do not follow them:\n`);
  for (const b of behind) console.error(`  ${b}`);
  console.error('\n  `npm run version` makes them follow. To set a new version: `npm version <x.y.z>` at the repository root.\n');
  process.exit(1);
}
if (!CHECK) console.log(`Version ${version}: ${packages.length} packages, what they ask of each other, the engine's web address, the library's web address on the docs page, CITATION.cff and the lock file follow. Node floor ${floor}: the packages, the README, the page "Bring your own document" and the two workflows follow.`);
