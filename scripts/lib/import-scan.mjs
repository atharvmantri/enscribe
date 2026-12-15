// Reading the packages a JavaScript file loads: its import, export-from, dynamic import and require
// names, with comments taken out first. Plain Node, no dependencies. Shared by the root checks that ask
// what a file imports (check-boundary.mjs, check-shipped-imports.mjs), so both read a file the same way.

// Extract import/require SPECIFIERS (import syntax, not raw substrings — a bare substring
// match is a known false-positive trap: packages/ehtml/src/data.js carries an engine module
// path inside a prose string, which must NOT fire). Covers: static `import … from`,
// side-effect `import '…'`, `export … from '…'`, dynamic `import('…')`, `require('…')`.
// The clause charset between the keyword and `from` ([\w*\s{},$] — identifiers, braces,
// commas, `* as`) cannot cross quotes, parens, or punctuation, so prose containing the
// word "import" does not reach a later quoted string.
const SPECIFIER_PATTERNS = [
  /\b(?:import|export)\s+[\w*\s{},$]*?from\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\brequire(?:\.resolve)?\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
];

export function importSpecifiers(content) {
  const found = new Map(); // start index → specifier (dedupe overlapping pattern hits)
  for (const pattern of SPECIFIER_PATTERNS) {
    pattern.lastIndex = 0;
    for (let m; (m = pattern.exec(content)); ) found.set(m.index, m[1]);
  }
  return [...found.entries()].map(([index, spec]) => ({ index, spec }));
}

export const lineOf = (content, index) => content.slice(0, index).split('\n').length;

// Strip comments before scanning, preserving line numbers, so a comment citing a spec file
// as source-of-record (ubiquitous, fine, and expected — often markdown-backtick-quoted)
// never fires the literal scans. A small string-aware state machine, not a regex: a regex
// strip treats '/*' or '//' INSIDE a string literal as a comment opener and blanks real
// code after it — a silent green, the one failure direction this guard must not have.
// (Known residue: a regex literal containing '//' reads as a line comment and blanks the
// rest of its line — no such line exists in the scanned tree, and the miss is a rare
// manual-review gap, not a systematic one.)
export function stripComments(src) {
  let out = '';
  let mode = 'code'; // code | line | block | squote | dquote | template
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (mode === 'code') {
      if (c === '/' && n === '/') { mode = 'line'; i++; continue; }
      if (c === '/' && n === '*') { mode = 'block'; i++; continue; }
      if (c === "'") mode = 'squote';
      else if (c === '"') mode = 'dquote';
      else if (c === '`') mode = 'template';
      out += c;
    } else if (mode === 'line') {
      if (c === '\n') { mode = 'code'; out += c; }
    } else if (mode === 'block') {
      if (c === '*' && n === '/') { mode = 'code'; i++; }
      else if (c === '\n') out += c;
    } else { // inside a string: comments cannot start here; honor escapes
      if (c === '\\') { out += c + (n ?? ''); i++; continue; }
      if ((mode === 'squote' && (c === "'" || c === '\n')) ||
          (mode === 'dquote' && (c === '"' || c === '\n')) ||
          (mode === 'template' && c === '`')) mode = 'code';
      out += c;
    }
  }
  return out;
}
