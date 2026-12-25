// #54: smart typography — a DISPLAY-PROJECTION transform on the HTML (hast) tree.
//
// Converts typewriter punctuation to typographic forms in PROSE display output
// only: straight quotes → curly (context-aware open/close), `--`/`---` → en/em
// dash, `...` → ellipsis, and the arrow shorthands `-->`/`<--`/`<-->` → →/←/↔
// (#139). It runs at the HTML render stage, on the hast tree, and
// is NEVER stored in the canonical AST — so it never reaches `.emd` source,
// lift/lower, or the JATS export (the JATS channel carries only JATS-semantic
// content, never a display transform). Keeping it out of the AST is exactly what
// keeps the lift/lower round trip byte-clean on quotes (no source normalization,
// no "don't re-curl" parser special case).
//
// Verbatim-exempt — left byte-identical (the round-trip spec's exempt class):
// text inside inline code (<code>), code blocks (<pre>), math
// (<inline-math>/<display-math>, including the KaTeX MathML LaTeX annotation), and
// raw <script>/<style>/<svg>. Attribute values (e.g. link/URL targets in an href)
// are never touched — only text nodes are visited.
//
// Quote context across an opaque inline span (<code>, inline-math, or a
// data.verbatim literal) behaves as after a WORD char: an apostrophe immediately
// after the span closes (`parseCsv`'s → ’s), not opens — regardless of the span's
// literal last char (option (b): an inline span is a token). A trailing space in
// the FOLLOWING text still resets context to whitespace. Diagnostic error spans
// (parse-error / tag-error) are emitted data.verbatim at the interpreter so their
// literal grammar/regex tokens (Expected "$", ="'[\],]) are displayed unaltered.

// Verbatim subtrees: their text is left exactly as authored.
const SKIP = new Set(['code', 'pre', 'inline-math', 'display-math', 'script', 'style', 'svg']);

// Elements that do NOT reset quote context (a quote may span them). Every other
// element is a block boundary that resets context — so a quote opening a new
// block reads as an OPENING quote even if the previous block ended in a letter.
const INLINE = new Set([
  'a', 'em', 'strong', 'b', 'i', 'u', 's', 'span', 'sup', 'sub', 'cite', 'abbr',
  'mark', 'small', 'q', 'time', 'ins', 'del', 'var', 'wbr', 'br', 'code',
]);

// Opaque inline spans: their text is verbatim (SKIP) AND, on exit, quote context
// behaves as after a WORD char — an apostrophe right after `code`/inline-math
// closes (`parseCsv`'s → ’s), not opens, regardless of the span's literal last
// char (option (b): an inline span is a token). A trailing space in the FOLLOWING
// text still resets context to whitespace, so a span + space + quote opens
// normally. Block-level verbatim (pre, display-math, script, …) are NOT here —
// they reset context like any block boundary.
const VERBATIM_INLINE = new Set(['code', 'inline-math']);

// The quote context left after an opaque inline span or inline literal: a word
// char, so a following apostrophe/quote closes (option (b)).
const WORD = 'x';

// A quote is OPENING when preceded by start-of-block, whitespace, an opening
// bracket, a dash, or an already-opened curly quote (nested quotes).
const OPENS = /[\s –—([{“‘]/;
const isWord = (c) => /[A-Za-z0-9]/.test(c);

/** Educate one prose text run. `prev` is the last emitted char before it. */
function educate(text, prev) {
  // Dashes + ellipsis + arrows first (no quote-direction dependency).
  // ORDER MATTERS (#139): the arrow shorthands all contain `--`, so they MUST run
  // before the `---`/`--` dash rules — otherwise `-->` would become `–>` (en-dash)
  // rather than `→`. And `<-->` (which contains both `<--` and `-->`) must run
  // before `-->`/`<--`, or it would be eaten as `<` + `→` / `←` + `>`. Among the
  // dash rules, `---` still runs before `--`.
  const s = text
    .replace(/<-->/g, '↔') // U+2194 LEFT RIGHT ARROW
    .replace(/-->/g, '→')  // U+2192 RIGHTWARDS ARROW
    .replace(/<--/g, '←')  // U+2190 LEFTWARDS ARROW
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/\.\.\./g, '…');
  let out = '';
  let p = prev;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      out += (p === '' || OPENS.test(p)) ? '“' : '”';
    } else if (ch === "'") {
      const a = s[i + 1] ?? '';
      const b = s[i + 2] ?? '';
      const c = s[i + 3] ?? '';
      if (/\d/.test(a) && /\d/.test(b) && (c === 's' || c === 'S')) {
        out += '’'; // decade abbreviation: '90s
      } else if (isWord(p)) {
        out += '’'; // apostrophe / closing single after a word char
      } else {
        out += (p === '' || OPENS.test(p)) ? '‘' : '’';
      }
    } else {
      out += ch;
    }
    p = out[out.length - 1];
  }
  return out;
}

/**
 * One run of prose, educated by the rule above as if it began a block: the citation resolver gives it to a citation's
 * prefix and suffix, the author's words, which the page's citation HTML holds as a raw node this step does not enter
 * (cite.md, "A prefix and a suffix are words of the sentence"; #492). The style engine keeps the quotes it is handed.
 *
 * @param {string} text - prose, as typed
 * @returns {string}
 */
export function educateProse(text) {
  return educate(text, '');
}

/**
 * The rule over a tree of any shape: the walk that carries the quote context, IN PLACE. What a node is
 * to the rule is the adapter's: `kindOf(node)` gives one of
 *
 *   'text'             prose: its words (`getText` / `setText`) are educated, and the context is their
 *                      last character
 *   'space'            a space between words held as a node of its own (Pandoc's tree): the context is
 *                      a space
 *   'literal'          words shown exactly as given (an inline literal, an echoed tag, a diagnostic's
 *                      token, a citation's words, which the page holds as HTML): left alone, and the
 *                      context after them is a word
 *   'inline'           an element a quotation may span: its children are read in the same context
 *   'verbatim-inline'  an opaque inline span (code, inline math): left alone, and the context after it
 *                      is a word
 *   'block'            a block boundary: the context starts afresh
 *   'verbatim-block'   a block shown as typed (a code block, display math, raw SVG): left alone, and
 *                      the context starts afresh
 *   'raw'              an opaque raw island: the context starts afresh after it
 *   'apart'            content set apart from its line (a note's text, which the page sets elsewhere):
 *                      read in a context of its own, and in the line it stands as a word (its number)
 *   'other'            nothing to the rule (a comment, a value that is no content)
 *
 * and `childrenOf(node)` its children, in reading order. Inside a node left alone, words are not
 * touched, while the context still follows the structure (as it always has on the page).
 *
 * @param {object} tree
 * @param {{ kindOf: (n: object) => string, childrenOf: (n: object) => object[], getText: (n: object) => string, setText: (n: object, v: string) => void }} adapter
 * @returns {object} the tree
 */
export function educateTree(tree, { kindOf, childrenOf, getText, setText }) {
  let prev = '';
  const walk = (node, skip) => {
    const kind = kindOf(node);
    if (kind === 'text') {
      // Inside a verbatim subtree: byte-identical. The enclosing node's exit rule owns the quote
      // context, so leave prev.
      if (skip) return;
      const value = educate(getText(node), prev);
      setText(node, value);
      if (value) prev = value[value.length - 1];
      return;
    }
    if (kind === 'space') { if (!skip) prev = ' '; return; }
    // Inline literal text: byte-identical, and behaves as a WORD for the quote context that follows
    // (option (b)).
    if (kind === 'literal') { if (!skip) prev = WORD; return; }
    if (kind === 'raw') { prev = ''; return; } // opaque raw island
    if (kind === 'other') return;
    if (kind === 'apart') {
      for (const child of childrenOf(node)) { prev = ''; walk(child, skip); }
      prev = WORD;
      return;
    }
    const here = skip || kind === 'verbatim-inline' || kind === 'verbatim-block';
    // A block boundary resets quote context. Inline elements and opaque inline spans do not — a
    // quote may span them.
    if (kind === 'block' || kind === 'verbatim-block') prev = '';
    for (const child of childrenOf(node)) walk(child, here);
    // Exiting an opaque inline span: quote context behaves as after a word, so a following
    // apostrophe closes. (The curl bug was prev staying at the pre-span space because the span's
    // skipped text never advanced it.)
    if (kind === 'verbatim-inline') prev = WORD;
  };
  walk(tree, false);
  return tree;
}

/** What a node of the page's tree (hast) is to the rule: by the sets above. */
const HAST = {
  kindOf(node) {
    if (node.type === 'text') return node.data?.verbatim ? 'literal' : 'text';
    if (node.type === 'raw') return node.data?.verbatim ? 'literal' : 'raw';   // a raw node its producer marks (a citation's words, #964)
    if (node.type === 'root') return 'inline'; // the top: the context starts empty
    if (node.type !== 'element') return 'other';
    const tag = node.tagName;
    if (tag == null) return 'inline'; // read through, as the walk always read an element with no name
    if (VERBATIM_INLINE.has(tag)) return 'verbatim-inline';
    if (SKIP.has(tag)) return 'verbatim-block';
    return INLINE.has(tag) ? 'inline' : 'block';
  },
  childrenOf: (node) => node.children ?? [],
  getText: (node) => node.value,
  setText: (node, value) => { node.value = value; },
};

/**
 * Apply smart typography to a hast tree IN PLACE, returning it. Skips verbatim
 * subtrees (byte-identical) and tracks quote context across inline boundaries,
 * resetting it at block boundaries and opaque raw-HTML islands.
 *
 * @param {import('hast').Node} tree
 * @returns {import('hast').Node}
 */
export function smartTypography(tree) {
  return educateTree(tree, HAST);
}
