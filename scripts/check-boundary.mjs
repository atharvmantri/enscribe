// Language/engine boundary check (repo-split Stage 0) — the one-way dependency firewall
// from notes/enscribe-split-migration-plan.md. Wired into the root `test` script and CI
// (`npm run check:boundary`); plain Node, no dependencies; failure ergonomics modeled on
// docs-gen/check-docs-fresh.mjs (clear message, actionable instruction, non-zero exit).
//
// THE FRAMING (why this boundary exists): the repo will split into a language repo and an
// engine repo. The LANGUAGE layer is the normative definition of Enscribe — eHTML (the
// vocabulary), the shorthand vernacular, the taxonomies, the language specifications, and
// the authoring documentation. eHTML and the shorthand are the two registers of one
// language. The standing invariant: the specs and documentation are maintained to a level
// that, were the engine to disappear, it could be regenerated from them — output-identical,
// not byte-identical. The ENGINE (interpreter/renderer/editor/CLI) is one implementation
// of that language. The dependency direction is therefore one-way: the engine consumes the
// language (by package name only); the language depends on nothing engine-side.
//
// The constants below ARE the future repo-split cut line. Stage 0 pre-carves it inside the
// monorepo: the boundary is named and enforced here, and nothing moves.

import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importSpecifiers, lineOf, stripComments } from './lib/import-scan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ── The cut line ─────────────────────────────────────────────────────────────

// LANGUAGE — code surface (Rule 1 scans these for imports). Today the only code-consumable
// language artifact is the ehtml package; `packages/language` is reserved so a future
// umbrella package (if the Stage 2 dependency map earns one) lands inside the firewall
// without editing this script.
const LANGUAGE_CODE_DIRS = ['packages/ehtml', 'packages/language'];

// LANGUAGE — prose surface (Rule 2b protects these from engine-side filesystem reads;
// never scanned for imports — prose is not code).
const LANGUAGE_PROSE = ['notes/', 'DESIGN.md'];

// Explicitly excluded from ALL code scanning: dead prototype/bundle artifacts under notes/
// (e.g. notes/archive/old-docs*/…/enscribe.browser.global.js) reference engine packages but
// are not part of the normative surface — they must not fire Rule 1. (The whole notes/ tree
// is prose surface and unscanned; these are named so nobody "helpfully" narrows the skip.)
const PROSE_SCAN_EXCLUSIONS = ['notes/archive/', 'notes/spikes/', 'notes/table_grammar/'];

// ENGINE layer. docs-gen/ and root scripts count as engine-side consumers for Rules 2/2b.
const ENGINE_PACKAGES = ['@enscribejs/enscribe', '@enscribejs/cli'];
const ENGINE_DIRS = ['packages/enscribe', 'packages/cli'];

// UNASSIGNED (not scanned as language; scanned as outside-the-language consumers):
// docs-gen/, docs-source/, examples/ — their repo-of-residence is decided by the Stage 2
// dependency map, not here. docs-source/'s generated surfaces are derived artifacts
// emitted by docs-gen (guarded by docs-gen/check-docs-fresh.mjs).

// ── Allowlist ────────────────────────────────────────────────────────────────
// EMPTY — and the standing rule is that the Rule 1/1b allowlists must be empty for the
// split to proceed (the Stage 1 precondition). The one crossing that ever lived here —
// the engine-conformance test (#304) plus the `@enscribejs/enscribe` devDependency backing
// it — was relocated to the engine layer (packages/enscribe/test/example-render.test.js),
// where it consumes the vocabulary in the sanctioned direction, by package name. The
// constants remain as the declared mechanism should a future crossing ever need tracking;
// any entry added is temporary by definition and must shrink back to zero.
const RULE1_ALLOW = new Set([]);
// Manifest counterpart (engine devDependencies in a language manifest) — same standing
// rule. (Runtime `dependencies` get NO allowlist — always zero.)
const RULE1B_DEV_ALLOW = {};
// The permitted engine→prose reads — BOTH are check/generation-time-only drift guards
// (never on a shipped path; each skips when notes/ is absent), both live entries of the
// Stage-2 "specs as a published artifact" question, and both must be resolved (relocated
// or re-routed through a published artifact) before the physical split:
//   - gen-spec-data.mjs: the spec→artifact generator for the committed
//     spec-data.generated.json (CLAUDE.md §"Generated artifacts and their sources");
//     reads notes/specs/{render-quality,tag-forms-reference,idioms}.md.
//   - check-pipeline-roster.mjs (root `check:roster`, wave-1 walk merges): the
//     roster⇄registration lockstep guard; reads notes/specs/pipeline-contract.md's
//     roster table to compare it against index.js's `this.use(...)` order. The
//     engine-local alternative (a duplicated roster literal) would recreate the drift
//     the guard exists to kill, so the check-time read is the lesser coupling.
const RULE2B_ALLOW = new Set([
  'packages/enscribe/test/coverage/gen-spec-data.mjs',
  'scripts/check-pipeline-roster.mjs',
]);

// Never scanned: installed/derived/build trees, VCS internals, and this guard itself
// (its constants necessarily name both sides of the boundary).
//
// SKIP_FILE_NAMES — generated browser bundles, skipped by identity WHEREVER they land.
// The engine bundle embeds the eHTML VOCABULARY (packages/ehtml/src/data.js), whose
// `notes` prose fields cite spec files in the repo's markdown-backtick style
// (`DESIGN.md`, `notes/specs/data-store.md`). Minified into JS string literals those
// citations survive comment-stripping, and a backtick is a quote char to the Rule 2b
// bare-path scan — so the bundled form of language-side prose trips Rule 2b. At its
// source home (data.js, a language dir) that same text is Rule-1-only; the trip is
// pure relocation — the CLI's `--live` build (build-live.js) copies the bundle into
// engine-side scan scope (examples/*-live/, docs-live asset dirs). The skip fires in
// walk(), before the language/engine branch, so it covers Rule 1 too. Filename skip,
// not a git-check-ignore skip, is deliberate: the scan scope stays explicit and
// self-contained (plain Node, no git subprocess) and cannot be silently narrowed by a
// .gitignore edit elsewhere — the one failure direction this guard must not have is the
// silent green. Only enscribe.browser.global.js is copied out of dist/ today
// (SHELL_ASSET_SPECS); the ESM sibling enscribe.browser.js carries the same data but no
// mechanism ships it, so it is intentionally not listed — a future copier of it would
// fail loud (red), the acceptable direction, and earn its own entry then.
const SKIP_DIR_NAMES = new Set(['node_modules', '.git', 'dist']);
const SKIP_ROOT_DIRS = new Set(['site']); // Pages build output (build:site)
const SKIP_FILE_NAMES = new Set(['enscribe.browser.global.js']);
const SELF = 'scripts/check-boundary.mjs';

// ── Scanning ─────────────────────────────────────────────────────────────────

const violations = []; // { file, line, rule, detail }

const isLanguageCode = (rel) => LANGUAGE_CODE_DIRS.some((d) => rel === d || rel.startsWith(d + '/'));
const isProse = (rel) => LANGUAGE_PROSE.some((p) => (p.endsWith('/') ? rel.startsWith(p) : rel === p));

function* walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const abs = join(dir, entry.name);
    const rel = relative(ROOT, abs).split(sep).join('/');
    if (entry.isDirectory()) {
      if (SKIP_DIR_NAMES.has(entry.name)) continue;
      if (SKIP_ROOT_DIRS.has(rel)) continue;
      if (isProse(rel + '/')) continue; // prose surface (incl. PROSE_SCAN_EXCLUSIONS) — never code-scanned
      yield* walk(abs);
    } else if (entry.isFile()) {
      if (rel === SELF || isProse(rel)) continue;
      if (SKIP_FILE_NAMES.has(entry.name)) continue; // generated bundle — never scanned, wherever it lands
      if (rel.endsWith('.js') || rel.endsWith('.mjs') || rel.endsWith('.cjs')) yield rel;
    }
  }
}

const resolvesInto = (fileRel, spec, dirs) => {
  if (!spec.startsWith('.')) return false;
  const target = relative(ROOT, resolve(ROOT, dirname(fileRel), spec)).split(sep).join('/');
  return dirs.some((d) => target === d || target.startsWith(d + '/'));
};
const namesPackage = (spec, pkgs) => pkgs.some((p) => spec === p || spec.startsWith(p + '/'));

// Quoted BARE-PATH literals (the filesystem-read pattern). Whitespace-free between the
// quotes: a path handed to fs is a bare path ('notes/specs/idioms.md'), while a diagnostic
// message that merely MENTIONS a spec path is a sentence — spaces exclude it. Runs on
// comment-stripped content.
function quotedLiterals(content, needle) {
  const quote = "['\"`]";
  const inside = "[^'\"`\\s]*";
  const re = new RegExp(quote + inside + needle + inside + quote, 'g');
  const hits = [];
  for (let m; (m = re.exec(content)); ) hits.push({ index: m.index, text: m[0] });
  return hits;
}

// A path assembled from join()/resolve() segments evades the bare-path scan — the real
// prose read (gen-spec-data.mjs) builds join(__dirname, …, 'notes', 'specs'). Catch the
// segment form. The gap is [^;]*? (lazy, statement-bounded): it must cross newlines and
// nested call parens — join(dirname(fileURLToPath(import.meta.url)), '..', 'notes', …) is
// this repo's dominant root-building idiom — so a paren-bounded gap would silently miss
// it. The looseness can over-fire (an array .join() plus an unrelated quoted segment in
// one statement): a rare manual-review failure, preferred over the silent skip.
function joinSegments(content, ...segments) {
  const seg = (s) => `['"]${s}['"]`;
  const re = new RegExp(`\\b(?:join|resolve)\\s*\\([^;]*?${segments.map(seg).join('\\s*,\\s*')}`, 'g');
  const hits = [];
  for (let m; (m = re.exec(content)); ) hits.push({ index: m.index, text: m[0].replace(/\s+/g, ' ') });
  return hits;
}

for (const rel of walk(ROOT)) {
  const content = stripComments(readFileSync(join(ROOT, rel), 'utf8'));

  if (isLanguageCode(rel)) {
    // Rule 1 — the firewall: language never imports engine.
    if (RULE1_ALLOW.has(rel)) continue; // empty today; any future entry must shrink back to zero
    for (const { index, spec } of importSpecifiers(content)) {
      if (namesPackage(spec, ENGINE_PACKAGES) || resolvesInto(rel, spec, ENGINE_DIRS)) {
        violations.push({ file: rel, line: lineOf(content, index), rule: 'Rule 1 (language must not import engine)', detail: `'${spec}'` });
      }
    }
  } else {
    // Rule 2 — by-name routing: nothing outside the language layer reaches its internals
    // by path; cross-boundary consumption is via the @enscribejs/ehtml package name.
    for (const { index, spec } of importSpecifiers(content)) {
      if (resolvesInto(rel, spec, LANGUAGE_CODE_DIRS)) {
        violations.push({ file: rel, line: lineOf(content, index), rule: 'Rule 2 (import language by package name, not by path)', detail: `'${spec}'` });
      }
    }
    for (const dir of LANGUAGE_CODE_DIRS) {
      const hits = [
        ...quotedLiterals(content, dir),
        ...joinSegments(content, ...dir.split('/')),
      ];
      for (const { index, text } of hits) {
        violations.push({ file: rel, line: lineOf(content, index), rule: 'Rule 2 (no path literal into language internals)', detail: text });
      }
    }
    // Rule 2b — the prose surface: engine-side code never reads notes/ or DESIGN.md by
    // filesystem path. If code ever needs spec content programmatically, that is the
    // Stage-2 "specs as a published artifact" question — this fails loud so the need
    // surfaces as a decision, not a quiet path read.
    if (!RULE2B_ALLOW.has(rel)) {
      // (?<![\w-]) not \b: a hyphen is a word boundary, so \bnotes/ would false-fire on
      // hyphenated non-prose paths like 'release-notes/v1.md'.
      const hits = [
        ...quotedLiterals(content, '(?<![\\w-])notes/'),
        ...quotedLiterals(content, 'DESIGN\\.md'),
        ...joinSegments(content, 'notes'),
      ];
      for (const { index, text } of hits) {
        violations.push({ file: rel, line: lineOf(content, index), rule: 'Rule 2b (engine code must not read the prose surface by path)', detail: text });
      }
    }
  }
}

// Rule 1b — manifest direction: no LANGUAGE package.json names an ENGINE package in its
// runtime dependencies; devDependencies only via the allowlist above.
for (const dir of LANGUAGE_CODE_DIRS) {
  const manifestRel = dir + '/package.json';
  let raw;
  try { raw = readFileSync(join(ROOT, manifestRel), 'utf8'); } catch { continue; } // absent — packages/language is reserved, not yet real
  let manifest;
  try { manifest = JSON.parse(raw); } catch {
    // A manifest that exists but cannot be parsed vacates the direction check — fail
    // loud rather than skip-and-stay-green (the project's standing guard convention).
    violations.push({ file: manifestRel, line: 1, rule: 'Rule 1b (language manifest unparseable — direction check cannot run)', detail: 'invalid JSON' });
    continue;
  }
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const dep of Object.keys(manifest[field] ?? {})) {
      if (ENGINE_PACKAGES.includes(dep)) {
        violations.push({ file: manifestRel, line: 1, rule: `Rule 1b (language ${field} must not name an engine package)`, detail: dep });
      }
    }
  }
  const devAllow = RULE1B_DEV_ALLOW[manifestRel] ?? [];
  for (const dep of Object.keys(manifest.devDependencies ?? {})) {
    if (ENGINE_PACKAGES.includes(dep) && !devAllow.includes(dep)) {
      violations.push({ file: manifestRel, line: 1, rule: 'Rule 1b (unallowlisted engine devDependency in a language package)', detail: dep });
    }
  }
}

if (violations.length > 0) {
  console.error('');
  console.error('[boundary] the language/engine boundary is violated:');
  console.error('');
  for (const v of violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
    console.error(`  ${v.file}:${v.line} — ${v.rule} — ${v.detail}`);
  }
  console.error('');
  console.error('  The boundary is one-way: the language layer (packages/ehtml + the specs/notes prose');
  console.error('  surface) is the normative definition; the engine (packages/enscribe, packages/cli)');
  console.error('  consumes it only via the @enscribejs/ehtml package name, and the language imports');
  console.error('  nothing engine-side. See notes/enscribe-split-migration-plan.md (Stage 0).');
  console.error('');
  process.exit(1);
}

// Quiet success — no output, exit 0 (mirrors check-data-fresh / check-docs-fresh).
