// The `enscribe` command-line interface.
//
// A thin layer over the existing pipelines — it adds no capability the library
// does not already have. Two commands for v0.1.0:
//
//   enscribe render <input.emd>        → HTML   (runArticleFile → stringify)
//   enscribe export-jats <input.emd>   → JATS   (runArticleFile → enscribeToJats; one route, #576)
//   enscribe lift <input.emd>          → canonical Enscribe source
//                                        (liftToCanonicalMdast → serializeCanonical)
//
// The CLI lives in its own package (`@enscribejs/cli`) rather than inside the
// headline `enscribe` library, because the `export-jats` / `import-jats`
// commands need the JATS bridge (the `jats-export` / `jats-import` modules in
// this package), which itself depends on the interpreter — folding the CLI and
// JATS code into `enscribe` would bloat the library and couple it to the
// filesystem-bound CLI surface.

import { readFileSync, writeFileSync, existsSync, copyFileSync, cpSync, statSync, lstatSync, unlinkSync, rmdirSync } from 'node:fs';
import { dirname, resolve, join, basename, extname, isAbsolute, relative, sep } from 'node:path';
import { createRequire } from 'node:module';
import { buildEnscribePipeline, liftToCanonicalMdast, canonicalizeTree, missedReads, readNamedFile, preloadSources, ENSCRIBE_LOADED_SOURCES, ENSCRIBE_PAGE_TREE, KATEX_CDN_URL, DOCUMENT_FONTS_CDN_URL, writeBuiltFile, publishBookPages, extractDocumentTitle, extractTitleFromTree, suppressMessagesIfQuiet, libraryErrorText } from '@enscribejs/enscribe';
import { ENSCRIBE_CONFIG, ENSCRIBE_FILES_READ } from '@enscribejs/enscribe/core/file-data-keys';
import { emitDocumentShell } from '@enscribejs/enscribe/shell/document-shell.js';
import { escapeHtmlAttr } from '@enscribejs/enscribe/core/escape-html';
import { VFile } from 'vfile';
import { renderArticleFile, runArticleFile, assembleAndNumber, readAndNumberHtml } from './render-document.js';
import { createDiagnostics, diagnosticsScript } from './diagnostics.js';
import { CliError } from './lib/cli-error.js';
import { Refusal } from '@enscribejs/enscribe/core/refusal';
import { readFailureReason, FILE_NOT_FOUND } from '@enscribejs/enscribe/core/read-failure';
import { writeFileGuarded, copyFileGuarded, copyFolderGuarded, mkdirGuarded } from './lib/safe-write.js';
import { buildLiveFolder, buildSingleFile, copyShellAssets, singleFileWords, liveFolderWords, notThere } from './build-live.js';
import { buildStaticWebsite, pageFileNames, EDITOR_FILES } from './static-website.js';
import { pdfSayings, makePdfPicture, pdfLines } from './pdf-pictures.js';
import { enscribeToJats, jatsRefusal } from './jats-export/index.js';
import { importJats } from './jats-import/index.js';
import { serializeCanonical, nameOfNode } from './serialize-canonical.js';
import { picturesFolder, heldPictureNames } from './picture-files.js';
import { detectFormat, tableFor, runPandoc, convertPandoc, pandocNodes, pandocSaid, writePandoc, requirePandocMinimum, PANDOC_WRITERS, PANDOC_LIMITS, LONGEST_TIME_LIMIT, isTimeLimit, isMemoryLimit } from './pandoc-import.js';
import { readInFiles } from './latex-source.js';
import { exportPandocTree, exportTableFor, writerOptions, LIBRARY_MARK } from './pandoc-export.js';

const require = createRequire(import.meta.url);
const PKG = require('../package.json');

// CliError (the command's own refusal, said in one line, as every refusal is) lives in
// ./lib/cli-error.js so build-live.js can throw it too without a circular import. Imported above.

const TOP_HELP = `enscribe — command-line tools for the Enscribe authoring system

Usage:
  enscribe <command> [options]

Commands:
  render <input.emd>       Render an Enscribe document to a standalone HTML page
  build <master.emd>       Assemble a multi-file master document, then render it
  export-jats <input.emd>  Export an Enscribe document to JATS 1.3 XML
  export <input.emd>       Export an Enscribe document to Quarto or LaTeX via pandoc
  import-jats <input.xml>  Import a JATS XML article (→ HTML, or --emd source)
  import <input>           Import LaTeX / Quarto / DOCX / … via pandoc
  lift <input.emd>         Rewrite mixed markdown/sigil source to canonical form
  lower <input.emd>        Rewrite to a shorter form (sigils; --markdown idioms)

Options:
  -h, --help     Show this help
  -v, --version  Show the version

Run 'enscribe <command> --help' for command-specific options.
`;

const LIFT_HELP = `enscribe lift — rewrite a document to canonical Enscribe form

Takes Enscribe source that mixes markdown idioms (\`# Title\`, \`**bold**\`),
sigil shorthands (\`<# Title #>\`), and canonical named tags, and emits
equivalent source in canonical named-tag form (\`<section | Title>\`, \`<b | bold>\`).

Usage:
  enscribe lift <input.emd> [options]

Options:
  -o, --output <file>  Write canonical source to <file> (default: stdout)
  --quiet              Suppress warnings
  -h, --help           Show this help

Notes:
  - Markdown math and inline code, and the math and code sigils, come out in
    their sigil forms (<$ … $>, <\$\$ … \$\$>, <\` … \`>, <\`\`\` … \`\`\`>). A math
    sign takes no settings, so mathematics with a label, a class, a flag or an
    environment word comes out as its named tag (<display-math #eq:x> …).
  - A Markdown fenced code block and a thematic break (---) are written back
    as Markdown.
  - Lists are written as <list> with <li> items.
  - A Markdown link is not an Enscribe form; it is written back as text.
  - Best-effort: common documents round-trip exactly; rare escaping edge cases
    may need manual cleanup.
`;

const IMPORT_JATS_HELP = `enscribe import-jats — import a JATS XML article

Parses a JATS 1.3 article and renders it through Enscribe. By default the output
is a complete, styled, standalone HTML page — doctype, <title> taken from the
article's title, the default stylesheet inlined — pipe it to a file and open it,
nothing else needed. With --emd it is canonical Enscribe source instead.

Usage:
  enscribe import-jats <input.xml> [options]

Options:
  --emd                Output canonical .emd source instead of HTML
  --fragment           Emit the bare eHTML fragment (no doctype/head/stylesheet)
  --css <path-or-url>  Link the given stylesheet from <head> INSTEAD of inlining
                       the default (obtain the default via 'render --emit-css')
  --title <text>       Override the derived page title
  -o, --output <file>  Write to <file> (default: stdout)
  --embed              Self-contained HTML (default; ignored with --emd)
  --no-embed           Link assets externally
  --quiet              Suppress warnings (including dropped-element notes)
  -h, --help           Show this help

Import is deliberately lossy and incremental: this release maps the structural
skeleton and inline formatting; citations, math, figures, tables, and the rest
are dropped with a note (later Phase 13 slices add them).
`;

const IMPORT_HELP = `enscribe import — import LaTeX / Quarto / DOCX / … via pandoc

Shells out to pandoc to read the input, then converts it to Enscribe. By default
the output is a complete, styled, standalone HTML page — doctype, <title> taken
from the document's title, the default stylesheet inlined — pipe it to a file
and open it, nothing else needed. With --emd it is canonical Enscribe source
instead. Requires Pandoc 3.10 or later on PATH (https://pandoc.org/installing.html).

Pandoc runs in the input's folder, so \\input and \\include resolve as LaTeX
resolves them, and it runs under a time and a memory limit: some inputs make
Pandoc read without end. What Pandoc warns about is reported with the run's
other messages.

A Quarto or R Markdown file (.qmd, .Rmd) is read as Quarto reads it. Each code
cell becomes a listing of its code, with its options kept; nothing runs, and the
run says so once. Inline expressions and shortcodes are kept as typed. A line
holding only {{< include file >}} is replaced by that file's text, as Quarto
does; the run names the files, and the split into files is not kept.

A file that holds its pictures inside it (.docx, .odt, .epub, .rtf, .ipynb) has
the ones the output shows written beside the output, in a folder named after it
(paper-media/ beside paper.emd; for standard output, after the input, in the
current folder), each under a name made from its bytes; the run says so in one
line. A file already there with other bytes stops the import before anything
is written. A picture the file names by an address is not fetched. One it names
by a path stays where it is; a page written into another folder takes a copy
with it.

Usage:
  enscribe import <input> [options]

Options:
  --from <format>      Read the file as this format, whatever its name ends in:
                       docx, latex, quarto, rmarkdown, markdown, rst, …
  --emd                Output canonical .emd source instead of HTML
  --fragment           Emit the bare eHTML fragment (no doctype/head/stylesheet)
  --css <path-or-url>  Link the given stylesheet from <head> INSTEAD of inlining
                       the default (obtain the default via 'render --emit-css')
  --title <text>       Override the derived page title
  -o, --output <file>  Write to <file> (default: stdout)
  --embed              Self-contained HTML (default; ignored with --emd)
  --no-embed           Link assets externally
  --pandoc-time <seconds>
                       Stop Pandoc after this many seconds (default ${PANDOC_LIMITS.seconds}, at most ${LONGEST_TIME_LIMIT})
  --pandoc-memory <size>
                       Pandoc's memory limit, e.g. 512m or 4g (default ${PANDOC_LIMITS.memory})
  --quiet              Suppress warnings (Pandoc's own, and what the import loses)
  -h, --help           Show this help

Format is detected from the extension (.tex .qmd .Rmd .md .docx .rst .adoc .org …).
A .qmd or .Rmd is read with Quarto's conventions: cross-references (@fig-x),
labels, and numbering only what carries a label.
Citations resolve from the bibliography files the document's bibliography field
names (a file it does not name is not read). A .tex is read with LaTeX's conventions:
\\label and \\ref, \\eqref, \\autoref and \\cref as references, displays numbered
by environment, theorems and proofs, \\appendix; what is lost is reported in plain
words, with its lines for a command Pandoc skips, a missing file and a comment.
`;

const LOWER_HELP = `enscribe lower — rewrite a document to a shorter authoring form

Takes Enscribe source and lowers canonical named tags to their shorter forms:
sections become sigils (\`<# Title #>\`); with --markdown, headings and bold /
italic / strike also become markdown (\`# Title\`, \`**bold**\`, \`*italic*\`,
\`~~struck~~\`). Elements with no shorter form (\`<u>\`, \`<q>\`, \`<a>\`,
\`<note>\`, \`<cite>\`, \`<xref>\`, the theorem family, …) stay in Enscribe form,
so the output is "as short as possible", not pure markdown.

Usage:
  enscribe lower <input.emd> [options]

Options:
  --markdown           Also use markdown heading/bold/italic/strike forms
  -o, --output <file>  Write to <file> (default: stdout)
  --quiet              Suppress warnings
  -h, --help           Show this help
`;

const RENDER_HELP = `enscribe render — render an Enscribe document to a complete, styled HTML page

The default output is a standalone document: doctype, <title> taken from the
document's own <title> element, and the default stylesheet inlined — pipe it to
a file and open it, nothing else needed.

Usage:
  enscribe render <input.emd> [options]

Examples:
  enscribe render paper.emd -o paper.html      # a styled, standalone page
  enscribe render paper.emd --css house.css    # link YOUR stylesheet instead
  enscribe render --emit-css > enscribe.css    # obtain the default stylesheet
  enscribe render paper.emd --fragment         # bare eHTML for embedding

Options:
  -o, --output <file>  Write to <file> (default: stdout). In another folder than
                       the document's, the pictures it shows are copied beside it
  --fragment           Emit the bare eHTML fragment (no doctype/head/stylesheet)
                       for embedding in a host page or pipeline — the pre-1.0
                       default, now opt-in
  --css <path-or-url>  Link the given stylesheet from <head> INSTEAD of inlining
                       the default one (theme a set of documents with one file;
                       pair with --emit-css to start from the default sheet)
  --emit-css           Print the default stylesheet and exit (no input needed)
  --title <text>       Override the derived page title
  --embed              Math and font styles inlined into the page (default)
  --no-embed           Link math/font assets from CDNs instead (smaller file,
                       needs network; the document stylesheet is inlined either
                       way — use --css to externalize it)
  --dsl-mode <mode>    Diagram (Mermaid/ABC) rendering: live-inline (default
                       when embedding), live-link (default with --no-embed),
                       static, skip
  --toc                Add a table-of-contents sidebar (--toc=auto to show it
                       only past three sections)
  --theme <name>       Apply a theme: default, modern, compact, or tufte
                       (injects the theme's token overrides — and a full-selector
                       theme's structural rules — after the stylesheet)
  --chapter-nav        For a book with --toc, opt into the single-chapter PAGING
                       view (default off — the book renders as one scrolling
                       document with chapter-navigation chrome)
  --quiet              Suppress warnings
  -h, --help           Show this help
`;

const BUILD_HELP = `enscribe build — assemble a multi-file master document, then render it

A master document names its child files with <section src> / <chapter src> entries,
and a child may name further files the same way; build loads each one (a path is
relative to the file that writes it), stitches them into one tree in document
order, and renders it as an article or book per <meta type>.

A BOOK builds to SEPARATE per-chapter pages by default — one standalone HTML page per
chapter at a per-chapter URL (e.g. 1-introduction.html), plus index.html, each with
the reading-interface chrome and cross-chapter references linking across pages. Pass
-o <dir> to choose the output directory. --single-page builds the whole book as one
complete, styled, standalone HTML file instead. Articles are always single-page.

A document written in HTML (an .html file, its root <emd-article> or <emd-book>, or a page
with no root tag, read as an article) is read into the same tree; a message about it names
its line. An article written in HTML builds
to its built file: the file as written, with Enscribe's parts written into its tags, which
a browser shows with no JavaScript, and Enscribe's stylesheet, default.css, beside it.
With --fragment it gives the page an .emd file gives. A book written in HTML builds as a
book in the shorthand does.

Usage:
  enscribe build <master.emd> [options]
  enscribe build <document.html> [options]

Options:
  -o, --output <path>  Output file (single-page) or DIRECTORY (separate-pages book);
                       in another folder than the document's, the pictures the
                       pages show are copied beside them
  --separate-pages     Build a book as separate per-chapter pages (book default)
  --single-page        Build the whole book/article as one complete, styled,
                       standalone HTML document (doctype, <head>, default.css)
  --fragment           --single-page: emit the bare document fragment (no <head>/
                       shell) for embedding in a host page (no effect on a
                       separate-pages/website build, which is inherently multi-file)
  --css <href>         --single-page: link this stylesheet instead of inlining
                       default.css
  --title <text>       --single-page: override the document <title>
  --live               Build a live folder (-o <dir>): the document, every file it
                       reads, shows or links to, and a page that renders it in
                       the browser (serve the folder; ?edit opens the editor)
  --single-file        Build ONE .html holding the document, exactly as written,
                       and the files it reads and shows (not a file it only links
                       to); it opens from disk. Editable when the document is one
                       file; Save writes the page again, with the changes
  --site-url <address> A website: where it is published. It gives a page shared in a
                       chat or a post its picture (the site's assets/icon-512.png),
                       and its pages' copies (--one-file) lead there
  --one-file <slug>    A website: also write that page as one file beside it
                       (<slug>.html), from the same source, with everything
                       inside; its links lead to the published site. Needs
                       --site-url. May be given more than once
  --assets <mode>      Chrome/display asset delivery for --live / --single-file:
                       siblings (default for --live: copy assets flat),
                       cdn (default for --single-file: pinned jsDelivr),
                       inlined (embed engine + CSS + fonts + KaTeX + hover
                       previews + editor → no network, except to draw
                       diagrams: Mermaid and abcjs load from the web;
                       --single-file opens from file://)
  --embed              Math and font styles inlined into the page (default)
  --no-embed           Link assets externally (fonts / KaTeX CSS from CDNs)
  --dsl-mode <mode>    DSL rendering mode: skip, live-link, live-inline, static
  --quiet              Suppress warnings
  -h, --help           Show this help

Note:
  Article and book master assembly both work, with cross-file numbering and
  cross-references resolved across the children. A book builds to separate per-
  chapter pages by default (--single-page for the whole book in one file).
  Cross-file citation/bibliography registry merge and placement markers
  (toc / endnotes / bibliography) are still deferred.
`;

const EXPORT_HELP = `enscribe export — export an Enscribe document to Quarto or LaTeX via pandoc

Turns the document into Pandoc's tree, by the rows of the table of Pandoc's tree,
and has Pandoc's writer write the file: a .qmd for Quarto, a .tex for LaTeX.
What does not translate is reported in plain words, each once with its count; the
page "What translates" lists every construct. Requires Pandoc 3.10 or later on
PATH (https://pandoc.org/installing.html).

Usage:
  enscribe export <input.emd> --to <quarto|latex> [options]

Options:
  --to <format>        quarto or latex
  -o, --output <file>  Write to <file> (default: stdout)
  --pandoc-time <seconds>
                       Stop Pandoc after this many seconds (default ${PANDOC_LIMITS.seconds}, at most ${LONGEST_TIME_LIMIT})
  --pandoc-memory <size>
                       Pandoc's memory limit, e.g. 512m or 4g (default ${PANDOC_LIMITS.memory})
  --quiet              Suppress warnings (Pandoc's own, and what the export loses)
  -h, --help           Show this help
`;

const EXPORT_JATS_HELP = `enscribe export-jats — export an Enscribe document to JATS 1.3 XML

Usage:
  enscribe export-jats <input.emd> [options]

Options:
  -o, --output <file>  Write XML to <file> (default: stdout)
  --package            Emit a self-contained package instead of a lone XML file:
                       <outdir>/<name>.xml plus <outdir>/assets/ holding every
                       external file-backed asset (external <fig src>), with each
                       <graphic xlink:href> rewritten to assets/<name>. Requires
                       -o <dir>. Inline assets (inline SVG, DSL source, embedded
                       base64) stay inline. Without --package, external references
                       are emitted as-authored (they dangle) and a warning is shown.
  --quiet              Suppress warnings
  -h, --help           Show this help
`;

/**
 * Parse a command's argument list: one positional input file, an optional
 * `-o/--output`, and a small set of flags. Hand-rolled — the surface is tiny and
 * a dependency would be heavier than the code it replaces.
 */
function parseCommandArgs(args) {
  const opts = {
    input: null, output: null, help: false,
    embed: undefined, dslMode: undefined, quiet: false, markdown: false, emd: false,
    toc: undefined, theme: undefined, chapterNav: undefined, from: undefined, to: undefined,
    pages: undefined, package: false, assetDelivery: undefined,
    fragment: false, css: undefined, emitCss: false,
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-o' || a === '--output') {
      opts.output = args[++i];
      if (opts.output == null) throw new CliError('-o/--output needs a file argument');
    } else if (a === '--markdown') opts.markdown = true;
    else if (a === '--emd') opts.emd = true;
    else if (a === '--embed') opts.embed = true;
    else if (a === '--no-embed') opts.embed = false;
    else if (a === '--dsl-mode') {
      opts.dslMode = args[++i];
      const allowed = ['skip', 'live-link', 'live-inline', 'static'];
      if (!allowed.includes(opts.dslMode)) {
        throw new CliError(`--dsl-mode must be one of ${allowed.join(', ')} (got ${opts.dslMode ?? '(none)'})`);
      }
    } else if (a === '--quiet') opts.quiet = true;
    else if (a === '--package') opts.package = true;
    else if (a === '--toc') opts.toc = true;
    else if (a.startsWith('--toc=')) {
      const v = a.slice('--toc='.length);
      if (v !== 'auto' && v !== 'true' && v !== 'false') {
        throw new CliError(`--toc takes 'auto' (or use a bare --toc for always-on); got ${v}`);
      }
      opts.toc = v === 'auto' ? 'auto' : v === 'true';
    } else if (a === '--theme') {
      opts.theme = args[++i];
      if (opts.theme == null) throw new CliError('--theme needs a name (default, modern, compact, tufte)');
    } else if (a.startsWith('--theme=')) {
      opts.theme = a.slice('--theme='.length);
    } else if (a === '--chapter-nav') opts.chapterNav = true;
    else if (a === '--no-chapter-nav') opts.chapterNav = false;
    else if (a === '--fragment') opts.fragment = true;
    else if (a === '--css') {
      opts.css = args[++i];
      if (opts.css == null) throw new CliError('--css needs a stylesheet path or URL');
    } else if (a.startsWith('--css=')) opts.css = a.slice('--css='.length);
    else if (a === '--emit-css') opts.emitCss = true;
    else if (a === '--separate-pages') opts.pages = 'separate';
    else if (a === '--single-page') opts.pages = 'single';
    else if (a === '--live') opts.live = true;
    else if (a === '--single-file') opts.singleFile = true;
    else if (a === '--site-url') opts.siteUrl = siteAddress(args[++i]); else if (a === '--one-file') {
      const v = args[++i];
      if (!v || v.startsWith('-')) throw new CliError('--one-file needs the name of a page of the site (its slug)');
      (opts.oneFile ??= []).push(v);
    }
    else if (a === '--assets' || a.startsWith('--assets=')) {
      // The asset-delivery axis (#363; delivery-modes.md §"Asset delivery"): where the chrome + display
      // assets come from. Honored by --live and --single-file (the modes that admit it); see the build case.
      const v = a.startsWith('--assets=') ? a.slice('--assets='.length) : args[++i];
      const allowed = ['siblings', 'cdn', 'inlined'];
      if (!allowed.includes(v)) {
        throw new CliError(`--assets must be one of ${allowed.join(', ')} (got ${v ?? '(none)'})`);
      }
      opts.assetDelivery = v;
    }
    else if (a === '--edit') opts.edit = true;
    else if (a === '--title') { opts.title = args[++i]; if (opts.title == null) throw new CliError('--title needs a value'); }
    else if (a.startsWith('--title=')) opts.title = a.slice('--title='.length);
    else if (a === '--to') {
      opts.to = args[++i];
      if (opts.to == null) throw new CliError('--to needs a format: quarto or latex');
    } else if (a.startsWith('--to=')) {
      opts.to = a.slice('--to='.length);
    }
    else if (a === '--from' || a === '-f') {
      opts.from = args[++i];
      if (opts.from == null) throw new CliError('--from needs a format (e.g. docx, latex, quarto, markdown)');
    } else if (a.startsWith('--from=')) {
      opts.from = a.slice('--from='.length);
    } else if (a === '--pandoc-time' || a.startsWith('--pandoc-time=')) {
      // #538: the limits of the call to Pandoc (interchange.md, "The call to Pandoc"), for one run.
      const v = a.startsWith('--pandoc-time=') ? a.slice('--pandoc-time='.length) : args[++i];
      if (v == null) throw new CliError('--pandoc-time needs a number of seconds');
      if (!isTimeLimit(v)) throw new CliError(`--pandoc-time takes a whole number of seconds from 1 to ${LONGEST_TIME_LIMIT} (got ${v})`);
      opts.pandocTime = Number(v);
    } else if (a === '--pandoc-memory' || a.startsWith('--pandoc-memory=')) {
      // A size as Pandoc's runtime reads it (+RTS -M<size>): the form the one call accepts.
      const v = a.startsWith('--pandoc-memory=') ? a.slice('--pandoc-memory='.length) : args[++i];
      if (v == null) throw new CliError('--pandoc-memory needs a size (e.g. 512m, 4g)');
      if (!isMemoryLimit(v)) throw new CliError(`--pandoc-memory takes a size such as 512m or 4g (got ${v})`);
      opts.pandocMemory = v;
    } else if (a.startsWith('-')) throw new CliError(`unknown option: ${a}`);
    else if (opts.input == null) opts.input = a;
    else throw new CliError(`unexpected argument: ${a}`);
  }
  return opts;
}

/** Whether the command line reads a file as a document written in HTML: by its ending, `.html` or `.htm`. */
function isHtmlDocument(input) {
  return /\.html?$/i.test(input ?? '');
}

/** Read the input file, turning fs errors into helpful messages. */
function readInput(input) {
  if (!input) throw new CliError('no input file given (expected an .emd file)');
  try {
    return readFileSync(input, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') throw new CliError(`input file not found: ${input}`);
    if (e.code === 'EISDIR') throw new CliError(`expected a file but got a directory: ${input}`);
    throw new CliError(`could not read ${input}: ${readFailureReason(e)}`);
  }
}

/** Run `fn` with console warnings silenced when `quiet` is set. */
function withQuiet(quiet, fn) {
  if (!quiet) return fn();
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    return fn();
  } finally {
    console.warn = origWarn;
  }
}

// The DSL render default for every command that emits a STANDALONE HTML document
// (render, import-jats, import). The library default is 'skip' — meant for
// embedding into a host page that wires its own DSL runtime — but a standalone
// document must render its Mermaid / ABC blocks itself, or they ship as
// un-rendered <pre> source (#172). Mirror the KaTeX-CSS / fonts posture:
// embed → self-contained inline, external → CDN link. An explicit --dsl-mode wins.
function standaloneDslMode(opts, embedResources) {
  return opts.dslMode ?? (embedResources ? 'live-inline' : 'live-link');
}

// #395 D2 / #414: the standalone wrap for every command that emits a document
// (render, import, import-jats) — one default, one option surface. The DEFAULT
// output is a complete, styled, standalone page: the rendered fragment wrapped in
// the minimal document shell (doctype/charset/viewport, a real <title>, default.css
// inlined). What a newcomer pipes to a file and opens must look finished, like
// `quarto render` / `pandoc -s`. The fragment keeps carrying its own font/KaTeX
// assets per --embed/--no-embed (the shell adds none).
//   --fragment        the bare-eHTML fragment (for embedding into a host page/pipeline)
//   --css <path-url>  REPLACES the inlined default stylesheet with a <link> (an author
//                     theming N documents wants one stylesheet, not N inlined copies;
//                     the default sheet is obtainable via `render --emit-css`)
//   --title <text>    overrides the derived title (deriveTitle: the document's own
//                     <title>; fallback: the input filename)
// default.css is ~40 KB — small enough to inline under both embed modes (--no-embed
// governs the ~260 KB font/KaTeX payload, not the stylesheet).
// #398: the document-tier variant default, read off the rendered file's config map
// (config-discovery validated the value at the gate; anything but light/dark → auto).
function configThemeVariant(file) {
  const v = file?.data?.[ENSCRIBE_CONFIG]?.get('theme-variant');
  return v === 'light' || v === 'dark' ? v : undefined;
}

function wrapStandalone(html, opts, deriveTitle, messages = [], themeVariant = undefined) {
  if (opts.fragment) return html;
  const title = opts.title ?? (deriveTitle() || basename(opts.input, extname(opts.input)));
  const stylesheet = opts.css
    ? `<link rel="stylesheet" href="${escapeHtmlAttr(opts.css)}">`
    : `<style>\n${readDefaultCss()}\n</style>`;
  // #415 (channel 3): the run's diagnostics ride the artifact — a script block that
  // recapitulates them to the viewer's console. Zero messages ⇒ zero bytes. A
  // --fragment output carries none (the shell furniture belongs to the host page).
  // #398: <config theme-variant=light|dark> pins the document's variant on <html>;
  // auto/absent leaves the OS (prefers-color-scheme) in charge.
  return emitDocumentShell(html + diagnosticsScript(messages), { title, stylesheet, themeVariant });
}

// #414: the flag-contradiction checks shared by the three standalone commands.
// --fragment emits no <head> (nothing to link a stylesheet from); --emd emits
// Enscribe source, not HTML, so none of the shell flags apply — refuse rather
// than silently ignore authored intent.
function checkStandaloneFlags(opts) {
  if (opts.fragment && opts.css) {
    throw new CliError('--fragment emits the bare fragment (no <head>), so --css has nowhere to link; use one or the other');
  }
  if (opts.emd && (opts.fragment || opts.css || opts.title)) {
    throw new CliError('--emd emits Enscribe source (no HTML shell), so --fragment/--css/--title do not apply');
  }
}

// Thread the shared presentation flags (`--toc`, `--theme`, `--chapter-nav`) onto a pipeOpts
// object, mutating and returning it. ONE place, so `render` and `build` cannot drift apart:
// `build` silently dropped all three because it hand-built its pipeOpts and never copied render's
// three lines (#453 — a book built with `--theme tufte` came out unthemed). A new presentation
// flag joins here and both commands get it. (Delivery flags — --embed/--dsl-mode/--assetsDir —
// stay per-command: their defaults differ by command, unlike these presentation flags.)
function applyPresentationFlags(pipeOpts, opts) {
  if (opts.toc !== undefined) pipeOpts.toc = opts.toc;
  if (opts.theme) pipeOpts.theme = opts.theme;
  if (opts.chapterNav !== undefined) pipeOpts.chapterNav = opts.chapterNav;
  return pipeOpts;
}

function doRender(opts, diag) {
  const src = readInput(opts.input);
  // CLI default is self-contained (--embed); the library default is external.
  const pipeOpts = { embedResources: opts.embed ?? true, assetsDir: dirname(resolve(opts.input)) };
  // DSL runtime (mermaid / abc): the CLI produces standalone documents, so it must
  // render by default — otherwise a diagram block ships as un-rendered <pre> source
  // (the library default 'skip' is for embedding into a host that wires its own
  // runtime). Mirror the KaTeX-CSS / fonts posture (embed → self-contained inline;
  // external → CDN link). An explicit --dsl-mode overrides. Math needs no wiring:
  // it is pre-rendered to KaTeX HTML at build time and the CSS rides the same
  // embed/CDN switch (cssMode), so formulas already render.
  pipeOpts.dslMode = standaloneDslMode(opts, pipeOpts.embedResources);
  applyPresentationFlags(pipeOpts, opts);

  // #395 D2 (audit W3): the DEFAULT output is a complete, styled, standalone document.
  // The wrap and its option surface are shared with import / import-jats (#414) —
  // see wrapStandalone below for the full rationale.
  const wrap = (html, messages, file) => wrapStandalone(html, opts, () => extractDocumentTitle(src), messages, configThemeVariant(file));

  // #133 / #413 L5 / #626: a file named by a URL (a library, a table's data) cannot be read in the
  // synchronous render; a file on disk is read inside it (assetsDir). So render once, and when the
  // run's record names URLs nobody could read, fetch them and render again with them given — the
  // read-then-fetch rule every runtime follows (delivery-modes.md §"What travels with a document").
  // A document that names no URL renders once and stays synchronous (the sync test call sites).
  // #402: the vfile is seeded with the input path (filename provenance on every message), and only
  // the run that is kept is handed to the diagnostics seam.
  const read = (given) => ({ file: withQuiet(opts.quiet, () =>
    renderArticleFile({ value: src, path: opts.input, ...(given ? { data: givenData(given) } : {}) }, pipeOpts)) });
  return thenOrNow(readFetching(read), ({ file }) => {
    diag?.report(file);
    return wrap(String(file), file.messages, file);
  });
}

// #133: a src string is a URL (async-only) when it carries a scheme.
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** The `src` of each `<library>` in an imported tree, in document order. */
function librarySources(tree) {
  const out = [];
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'enscribeTag' && n.tagname === 'library' && typeof n.kwargs?.src === 'string') out.push(n.kwargs.src);
    for (const k of ['children', 'content']) if (Array.isArray(n[k])) n[k].forEach(walk);
  })(tree);
  return out;
}

/**
 * The one way a command reads a document that names a file on the web: a library's `src`, a citation style's file
 * (#944; delivery-modes.md, "Every command reads a file named by a web address"). `read(given)` is the command's read
 * step: it writes nothing, and gives back what it read with the run's file (`file`). It runs once; when the run's record
 * names web addresses nobody could read, they are fetched, once each, the step runs again with their text given, and the
 * run notes each address it fetched, so an author can see that the command reached the network. A document that names
 * no web address is read once, and what it read comes back as it is, not as a Promise.
 *
 * A read step can hold the runs of several documents: a website's build reads every page (#761). `filesOf` gives
 * them; what they missed is fetched once for all of them. The note of each address goes on the first run file whose
 * record read it and that keeps the note, past a quiet document (`<config quiet>`): `note(file)`, which the read step
 * may call itself on each file it reports before it says it (a website's pages list their messages in the page), and
 * which is called on each of the result's files after the read.
 * @template T
 * @param {(given: Record<string, { content: string } | { error: string }> | null, note: ((file: import('vfile').VFile) => void) | null) => T} read
 * @param {object} [o]
 * @param {(first: T) => boolean} [o.fetches] - whether to fetch for what the first read found: no for a website's
 *   main file, read only to tell its kind (its pages are read by the site's own read step, which fetches)
 * @param {(result: T) => import('vfile').VFile[]} [o.filesOf] - the run files a read step's result holds (default: its `file`)
 * @returns {T | Promise<T>}
 */
function readFetching(read, { fetches = () => true, filesOf = (r) => [r.file] } = {}) {
  const first = read(null, null);
  const urls = fetches(first) ? [...new Set(filesOf(first).flatMap((file) => missedReads(file)).filter((s) => URL_SCHEME.test(s)))] : [];
  if (urls.length === 0) return first;
  return preloadSources(urls, fetchSourceText).then((given) => {
    const said = new Set();
    const note = (file) => {
      const notes = [];
      for (const [name, got] of file.data?.[ENSCRIBE_FILES_READ] ?? []) {
        if (!urls.includes(name) || said.has(name) || typeof got.content !== 'string') continue;
        notes.push([name, file.info(`fetched from the web: ${name}`, undefined, 'read:fetched')]);
      }
      // The note follows the document's <config quiet>, as the run's other messages do: the run cleared them already.
      suppressMessagesIfQuiet(file);
      for (const [name, message] of notes) if (file.messages.includes(message)) said.add(name);
    };
    const result = read(given, note);
    for (const file of filesOf(result)) note(file);
    return result;
  });
}

/**
 * A diagnostics seam that holds the files it is given (`report`), to say them later: a read step writes nothing
 * (#944), and a website's build reports each page as it reads it. `files` are the files it was given, in order;
 * `replay(diag)` says each through the command's own seam, with what it holds then. (The site's builder reports with
 * `report` alone.)
 */
function holdReports() {
  const files = [];
  return {
    report: (file) => { if (!files.includes(file)) files.push(file); },
    get files() { return [...files]; },
    replay: (diag) => { for (const file of files) diag.report(file); },
  };
}

/** What a command does next with what it read: at once, or once its fetch is done. */
const thenOrNow = (value, next) => (typeof value?.then === 'function' ? value.then(next) : next(value));

/** The files a run is given, as a run's data: none when nothing was fetched. */
const givenData = (given) => (given ? { [ENSCRIBE_LOADED_SOURCES]: given } : undefined);

/** Fetch a library source URL's text; throws (→ a visible error) on a non-OK response. */
async function fetchSourceText(url) {
  const res = await fetch(url);
  // The answer alone: each message names the address itself (#919), and a 404 is `file not found` (core/read-failure.js).
  if (!res.ok) throw Object.assign(new CliError(`HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}`), { status: res.status });
  return res.text();
}

/**
 * Write a tree as Enscribe source — the ONE writer behind `lift`, `lower` and the importers'
 * `--emd` — in the register `target`. The importers give none: they write the canonical
 * register, the serializer's default. What the serializer has to report is put on `file` as
 * messages, and `file` then goes to the diagnostics seam: after the write, so no caller can
 * report a file the serializer has not finished with, and also when the write throws, so
 * what is on the file by then is not lost (delivery-modes.md §Diagnostics, "Commands that
 * write source"; #489).
 *
 * The serializer hands each event out as a fact, through a callback; the file, the wording
 * and the rule id are this module's — the importers' onDropped pattern (#402/#412), so the
 * serializer knows no channel.
 */
function writeSource(tree, file, diag, target) {
  try {
    return serializeCanonical(tree, {
      target,
      onNoSourceForm: (node) => file.message(
        `no source form for a ${nameOfNode(node)}: a marker was written in its place, and its text is not in the output`,
        node.position, 'serializer:no-source-form'),
      // No position: the serializer knows the document's strict mode, not the <config> node
      // that set it. The message names the file and the mode.
      onRegisterNotRead: ({ asked, written, strictMode }) => file.message(
        `strict-mode=${strictMode}: this document does not read the "${asked}" register, so the output is written in the "${written}" register (a shorter form would be literal text here)`,
        undefined, 'serializer:register-not-read'),
    });
  } finally {
    diag?.report(file);
  }
}

/**
 * Write an imported tree as Enscribe source: what `import --emd` and `import-jats --emd` write.
 * THE one place where both import commands hand a tree to the writer (#187, slice 3). An importer
 * builds the parser's shapes; the gate's steps make them canonical, and the serializer writes the
 * canonical tree (notes/specs/lift-lower-round-trip.md, "Imported trees: the read-back law"). What the gate says goes
 * on `file`, as on the HTML path, whose pipeline runs the same gate. The guards of the read-back law
 * and of the disposition tables call it, so they hold the command line's own path. It changes the
 * tree it is given.
 *
 * When the gate throws, `file` still goes to the seam, as when the write throws (writeSource):
 * the importer's messages already on it are not lost.
 */
export function writeImported(tree, file, diag) {
  try {
    canonicalizeTree(tree, file);
  } catch (err) {
    diag?.report(file);
    throw err;
  }
  return writeSource(tree, file, diag);
}

/**
 * The commands that rewrite a document's source, as an author types them, and the serializer
 * target each one writes. THE one statement of that map (#489, finding F24): doRewrite reads
 * it, and the register round-trip guard (test/register-roundtrip.test.js) runs its law over
 * it and checks that it names every target the serializer has.
 */
export const COMMAND_TARGETS = Object.freeze({
  'lift': 'canonical',
  'lower': 'shorthand',
  'lower --markdown': 'markdown',
});

/** `enscribe lift` and `enscribe lower`: one command, in the register its row names. */
function doRewrite(command, opts, diag) {
  const src = readInput(opts.input);
  // #489: one file for the run, made before the work.
  const file = new VFile({ path: opts.input });
  return rewriteSource(src, { command, markdown: opts.markdown, file, diag });
}

/**
 * What `enscribe lift` or `enscribe lower` writes for a source: the commands' own step, on text in hand. The docs
 * generator writes every page it makes through it, as `lower` (notes/specs/documentation.md, "Every page in signs"),
 * so a generated page is what `enscribe lower` writes for it.
 *
 * @param {string} src - the source
 * @param {object} o
 * @param {'lift'|'lower'} o.command - the command, a row of COMMAND_TARGETS
 * @param {boolean} [o.markdown] - `--markdown`: its row for `lower` alone; a command with no such row ignores it
 * @param {VFile} o.file - the run's file: what the gate and the writer say goes on it
 * @param {object} [o.diag] - the diagnostics seam the file goes to after the write
 * @returns {string} the source written in the command's register
 */
export function rewriteSource(src, { command, markdown = false, file, diag }) {
  const target = COMMAND_TARGETS[markdown ? `${command} --markdown` : command] ?? COMMAND_TARGETS[command];
  // Only parse + recursive-content + the normalize-to-canonical gate run (the structural
  // plugins are intentionally NOT run — see liftToCanonicalMdast); the tree is then
  // serialized back to source. What the gate says goes on the run's file, as the importers' does
  // (writeImported), and reaches the seam with what the writer says (#480).
  return writeSource(liftToCanonicalMdast(src, { file }), file, diag, target);
}

function doImportJats(opts, diag) {
  const xml = readInput(opts.input);
  return withQuiet(opts.quiet, () => {
    // #402/#412: the vfile exists BEFORE the importer runs, so import-time drops land
    // on it (a complete account, source lines included — not the old warn-once console
    // note), alongside the transform diagnostics from runSync.
    const file = new VFile({ path: opts.input });
    const tree = importJats(xml, {
      onDropped: (name, line) =>
        file.message(`jats-import: dropped ${name}`, line != null ? { line, column: 1 } : undefined, 'jats-import:dropped'),
    });
    if (opts.emd) return writeImported(tree, file, diag);
    // HTML: run the imported mdast tree through the interpreter transforms
    // (.runSync) and the HTML compiler (.stringify), self-contained by default.
    const embedResources = opts.embed ?? true;
    const proc = buildEnscribePipeline({ embedResources, dslMode: standaloneDslMode(opts, embedResources) });
    // #414: same standalone-by-default + --fragment/--css/--title surface as render
    // (#395 D2). The title comes from the imported tree's <title> (JATS
    // <article-title> post-conversion); fallback: the input filename. Derived
    // BEFORE runSync — the interpreter transforms mutate the tree in place and
    // consume the <meta><title> on the way to hast.
    const derivedTitle = extractTitleFromTree(tree);
    const html = proc.stringify(proc.runSync(tree, file), file);
    diag?.report(file);
    return wrapStandalone(html, opts, () => derivedTitle, file.messages, configThemeVariant(file));
  });
}

/**
 * What an import or an export loses, in the table's words (#187, slice 3; #536; notes/specs/
 * interchange.md, "Import loss accounting", "Export through Pandoc's tree"): the converter hands each
 * loss to `onDropped`, and `report` puts each message on the file once, with its count, as Pandoc's own
 * warnings are said (Pandoc's tree carries no position that would tell two apart). `source` names the
 * converter: `pandoc-import` or `pandoc-export`.
 */
export function lossAccount(source = 'pandoc-import') {
  const said = new Map();
  return {
    onDropped: (message) => said.set(message, (said.get(message) ?? 0) + 1),
    report: (file) => {
      // One word for every line, true of each: the sentence says what happened (reply 29-26; interchange.md).
      for (const [text, count] of said) file.message(`${source}: ${pandocSaid({ text, count })}`, undefined, `${source}:noted`);
    },
  };
}

/**
 * `enscribe export <input> --to <format>` (#536; interchange.md, "Export through Pandoc's tree"): the
 * document as Pandoc's tree, by the table's export rows, then Pandoc's writer for the format, through
 * the one call. What the run loses is put on the render run's file, in the rows' words, with what
 * Pandoc says; a document the export does not write yet is refused in one line, nothing written.
 */
function doExport(opts, diag) {
  if (!opts.input) throw new CliError('no input file given (an .emd to export)');
  if (!opts.to) throw new CliError('export needs --to quarto or --to latex');
  const writer = PANDOC_WRITERS[opts.to];
  if (!writer) throw new CliError(`export cannot write ${opts.to} yet: --to takes ${Object.keys(PANDOC_WRITERS).join(' or ')}`);
  const source = readInput(opts.input);
  const limits = { seconds: opts.pandocTime ?? PANDOC_LIMITS.seconds, memory: opts.pandocMemory ?? PANDOC_LIMITS.memory };
  // The Pandoc it needs, before the document is mapped: an older one stops the run with its one line, and
  // nothing is mapped or reported (interchange.md, "The Pandoc it needs").
  requirePandocMinimum(limits, 'export');
  // Pandoc runs in the folder the output goes to (the current one for standard output); a path the
  // output names is written from it, and what is written beside it is named after it (its library, the
  // folder of its pictures).
  const outDir = opts.output ? dirname(resolve(opts.output)) : process.cwd();
  const stem = basename(opts.output ?? opts.input).replace(/\.[^.]*$/, '');
  // The read step (#944): it writes nothing, and runs again with the files a fetch gave (readFetching). Each read keeps
  // its own account of what the export lost, so a first read's losses are never said.
  const read = (given) => withQuiet(opts.quiet, () => {
    const losses = lossAccount('pandoc-export');
    return { losses, ...exportPandocTree(source, opts.input, { table: exportTableFor(opts.to), outDir, name: stem, onDropped: losses.onDropped, given }) };
  });
  return thenOrNow(readFetching(read), ({ losses, tree, file, library, media }) => withQuiet(opts.quiet, () => {
    // The library's file replaces only one the export wrote (its first line says so); a picture's file
    // is named from its bytes, so one of that name holds them. Else the export stops, and writes nothing.
    const libraryPath = library === null ? null : join(outDir, `${stem}.bib`);
    if (libraryPath && existsSync(libraryPath) && !readFileSync(libraryPath, 'utf8').startsWith(LIBRARY_MARK)) {
      throw new CliError(`export: ${libraryPath} is there, and the export did not write it: it is not replaced, and nothing is written`);
    }
    for (const picture of media) {
      const at = join(outDir, picture.name);
      if (existsSync(at) && !readFileSync(at).equals(picture.bytes)) {
        throw new CliError(`export: ${at} is there, and holds another picture: it is not replaced, and nothing is written`);
      }
    }
    losses.report(file);
    try {
      const written = writePandoc(tree, writer.writer, {
        options: writerOptions(opts.to, tree),
        cwd: outDir,
        label: opts.output ?? `the export of ${opts.input}`,
        limits,
        onMessage: (said) => file.message(`pandoc-export: Pandoc: ${pandocSaid(said)}`, undefined, 'pandoc-export:pandoc-warning'),
      });
      if (libraryPath) writeFileGuarded(libraryPath, library);
      for (const picture of media) {
        mkdirGuarded(dirname(join(outDir, picture.name)));
        writeFileGuarded(join(outDir, picture.name), picture.bytes);
      }
      return written;
    } finally {
      suppressMessagesIfQuiet(file);
      diag?.report(file);
    }
  }));
}

function doImport(opts, diag) {
  if (!opts.input) throw new CliError('no input file given (a .tex / .qmd / .docx / … to import)');
  if (!existsSync(opts.input)) throw new CliError(`input file not found: ${opts.input}`);
  // #402/#412/#538: the vfile exists before Pandoc runs — what Pandoc says, an explicitly
  // named bibliography that cannot be read, and every unmapped pandoc node land on the
  // stream (pandoc's AST carries no positions; Pandoc's own words, and the node kind, are
  // the provenance the model allows).
  const file = new VFile({ path: opts.input });
  // #538: the limits of the call to Pandoc for this run (the flags, else the defaults).
  const limits = { seconds: opts.pandocTime ?? PANDOC_LIMITS.seconds, memory: opts.pandocMemory ?? PANDOC_LIMITS.memory };
  // The table that reads the file: Pandoc is given its macro file, and what it logs of a type the table
  // has rows for is said by those rows (notes/specs/interchange.md, "Pandoc's log").
  const table = tableFor(opts.input, opts.from);
  let ast;
  try {
    ast = runPandoc(opts.input, detectFormat(opts.input, opts.from), {
      table,
      limits,
      onMessage: (said) => file.message(`pandoc-import: Pandoc: ${pandocSaid(said)}`, undefined, 'pandoc-import:pandoc-warning'),
    });
  } catch (e) {
    // What Pandoc said before it stopped is reported first, as writeSource reports its file when
    // the write throws (#489); then the error, which the command's catch says: a refusal in one line
    // (no Pandoc, a format it cannot tell, Pandoc stopped, or a limit), anything else as a fault (#918).
    diag?.report(file);
    throw e;
  }
  return importAst(ast, opts, file, diag, table);
}

/**
 * What `enscribe import` makes of Pandoc's tree once Pandoc has read the file: the `.emd` (`--emd`) or the page, with
 * what the run loses said on `file`, and the pictures the file holds inside. One step for the command and for a tool
 * that imports a stored tree as the command does (scripts/gen-samples.mjs, documentation.md "Real papers, imported").
 */
export function importAst(ast, opts, file, diag, table = tableFor(opts.input, opts.from)) {
  // Paths an import writes (notes/specs/interchange.md): relative to the folder of the `.emd`, which
  // is -o's, or the current folder for standard output; the HTML path reads them from the source's.
  // `-o` that names no plain file (a link, a device such as /dev/stdout) is standard output, as for the render.
  const toFile = namesPlainFile(opts.output);
  const source = dirname(resolve(opts.input));
  const target = opts.emd ? (toFile ? dirname(resolve(opts.output)) : process.cwd()) : source;
  // The pictures the file holds inside, which the tree names (#677; "Paths an import writes"): written beside the output,
  // into a folder named after it, each under its bytes' name; the output names them from its own folder.
  const named = new Set([...pandocNodes(ast)].filter(({ node }) => node.t === 'Image').map(({ node }) => node.c[2][0]));
  const held = (ast.media ?? []).filter((m) => named.has(m.path));
  const where = picturesFolder(opts.input, toFile ? opts.output : undefined);
  const media = held.length ? { names: heldPictureNames(held), ...where, used: new Set() } : null;
  const text = withQuiet(opts.quiet, () => {
    const losses = lossAccount();
    // The main file, as Pandoc names it in its log, its text, and the files it reads in: where an entry stands, and
    // the comments, are read from them ("The LaTeX table").
    const main = { name: basename(opts.input), text: readFileSync(opts.input, 'utf8'), files: table === 'latex' ? readInFiles(opts.input) : [] };
    const tree = convertPandoc(ast, { table, source: main, onDropped: losses.onDropped, paths: { source, target }, ...(media ? { media } : {}) });
    losses.report(file);
    if (opts.emd) {
      // Nothing is rendered: a library the .emd names that cannot be read is said here, once, in the
      // engine's own words, as rendering the .emd would say it (reply 21-6). The HTML path renders,
      // and the engine says it there. The engine's one reader reads it, so the reason is the same plain one (#713).
      for (const src of librarySources(tree)) {
        if (URL_SCHEME.test(src)) continue; // fetched, and reported, when the .emd is rendered
        const got = readNamedFile(src, { assetsDir: target });
        if (got.error != null) file.message(`library-load: ${libraryErrorText(src, got.error)}`, undefined, 'library:load-failed');
      }
      return writeImported(tree, file, diag);
    }
    const embedResources = opts.embed ?? true;
    const proc = buildEnscribePipeline({ embedResources, dslMode: standaloneDslMode(opts, embedResources), assetsDir: source });
    // #414: same standalone-by-default + --fragment/--css/--title surface as render
    // (#395 D2). The title comes from the imported tree's <title> (pandoc metadata
    // post-conversion); fallback: the input filename. Derived BEFORE runSync —
    // the interpreter transforms mutate the tree in place and consume the
    // <meta><title> on the way to hast.
    const derivedTitle = extractTitleFromTree(tree);
    const html = proc.stringify(proc.runSync(tree, file), file);
    diag?.report(file);
    return wrapStandalone(html, opts, () => derivedTitle, file.messages, configThemeVariant(file));
  });
  // Only the pictures the output names are written (one inside a link, a figure's later panels, are not), each once.
  const files = new Map((held).map((m) => [media?.names[m.path], m.bytes]).filter(([name]) => media?.used.has(name)));
  const pictures = files.size ? {
    folder: where.folder,
    files: [...files].map(([name, bytes]) => ({ name, bytes })),
    from: basename(opts.input),
  } : null;
  return { text, pictures, toFile, outputThere: toFile && entryAt(resolve(opts.output)) !== null };
}

/** What is at a path, not through a link (a link is itself), or null. */
function entryAt(at) {
  try { return lstatSync(at); } catch { return null; }
}

/** Whether `-o` names a plain file: one that is there, not through a link, or one the run will make. */
function namesPlainFile(output) {
  if (!output) return false;
  try { return lstatSync(resolve(output)).isFile(); } catch (e) { return e.code === 'ENOENT'; }
}

/**
 * The pictures an import writes beside its output (#677; "Paths an import writes"), checked before anything is written:
 * a file of a picture's name holds its bytes, and is left; one that holds other bytes, a folder of that name, or a file
 * where the folder goes, stops the import with one line.
 */
function checkPictures(pictures) {
  if (!pictures) return;
  // The folder may be a link to a folder; a picture's name holds a plain file or nothing, so nothing is written through a link.
  const folder = (() => { try { return statSync(pictures.folder); } catch { return null; } })();
  if (folder && !folder.isDirectory()) {
    throw new CliError(`import: ${pictures.folder} is there, and is not a folder: the pictures are not written in it, and nothing is written`);
  }
  for (const { name, bytes } of pictures.files) {
    const at = join(pictures.folder, name);
    const file = entryAt(at);
    if (file && !file.isFile()) throw new CliError(`import: ${at} is there, and is not a picture: it is not replaced, and nothing is written`);
    if (file && !readFileSync(at).equals(bytes)) throw new CliError(`import: ${at} is there, and holds another picture: it is not replaced, and nothing is written`);
  }
}

/**
 * Write the pictures, before the output; what this run makes (the folder, the pictures not already there) is noted in
 * `made` as it is made, so it can be taken back when a later write fails. The folder is made in the output's folder,
 * which is not made.
 */
function writePictures(pictures, made) {
  if (!pictures) return;
  if (!existsSync(pictures.folder)) { mkdirGuarded(pictures.folder, {}); made.push(pictures.folder); }
  for (const { name, bytes } of pictures.files) {
    const at = join(pictures.folder, name);
    // Noted before it is written, so a picture a full disk cuts short is taken back too.
    if (entryAt(at) === null) { made.push(at); writeFileGuarded(at, bytes); }
  }
}

/** Take back what a run made, the last first (an output it made, its pictures, then its folder), when a later write fails. */
function takeBack(made) {
  for (const at of made.reverse()) {
    // A file is unlinked; the folder, made by this run, is removed only when empty.
    try { unlinkSync(at); } catch { try { rmdirSync(at); } catch { /* left: the run's own line names the failure */ } }
  }
}

/** Say what was written, in one line, as the render says what it copied beside a page. */
function sayPictures(pictures, opts, stream) {
  if (!pictures || opts.quiet) return;
  const n = pictures.files.length;
  stream.write(`Wrote the ${n === 1 ? 'picture' : `${n} pictures`} from ${pictures.from} into ${basename(pictures.folder)}/.\n`);
}

let _defaultCss = null;
/** default.css (the structural stylesheet) inlined into each separate-pages shell. */
function readDefaultCss() {
  if (_defaultCss == null) _defaultCss = readFileSync(require.resolve('@enscribejs/enscribe/default.css'), 'utf8');
  return _defaultCss;
}

/**
 * Where a website is published, as `--site-url` gives it (#824): the address of the folder its home page stands in,
 * with no query or `#…`; it ends in `/`, so the pages' addresses are made from it.
 */
export function siteAddress(given) {
  let url;
  try { url = new URL(given ?? ''); } catch { url = null; }
  if (!url || !/^https?:$/.test(url.protocol) || url.search || url.hash || /\.[a-z0-9]+$/i.test(url.pathname)) {
    throw new CliError(`--site-url needs the address of the folder the site is published at, such as https://example.org/site/ (not "${given ?? ''}")`);
  }
  return url.pathname.endsWith('/') ? url.href : `${url.href}/`;
}

/**
 * The pages of a website written also as one file each (#824; delivery-modes.md §Mode: Single-file, "A page of a website,
 * as one file"): beside the page, named after it, from the same source, with everything inside. Each carries where the
 * site is published, so its links lead there from a downloaded copy.
 * @returns {Map<string, string>} outputPath → HTML
 */
function oneFileCopies(opts, { references, sourceOf, look }, pages, given = null) {
  const copies = new Map();
  // What the copies say of their pictures in PDF is said once, with the site's own (#907): the build reads it from here.
  copies.pdfSaid = pdfSayings();
  if (!opts.oneFile?.length) return copies;
  if (!opts.siteUrl) throw new CliError('--one-file needs --site-url: the copy leads to the published site, so the build must know where it is');
  for (const slug of opts.oneFile) {
    const page = references.pages[slug];
    if (!page) throw new CliError(`--one-file ${slug}: the site has no page of that name`);
    const source = sourceOf.get(slug);
    if (!source) throw new CliError(`--one-file ${slug}: that page is written in the site's main file, so it has no source of its own`);
    const path = `${page.address}${slug}.html`;
    if (pages.has(path)) throw new CliError(`--one-file ${slug}: the site has a page at ${path} already`);
    const res = buildSingleFile({
      master: source, delivery: 'inlined', site: { slug, base: opts.siteUrl, references, ...look },
      warn: (m) => console.warn(`enscribe build (website): ${m}`), pdfSaid: copies.pdfSaid,
      // The files the site's build fetched (#944): the copy carries each one its page read, fetched once for both.
      given,
    });
    copies.set(path, res);
  }
  return copies;
}

function doBuild(opts, diag) {
  // #190 — multi-file master document. Parse the master, load and parse each `src`
  // structure child (`<section src>` / `<chapter src>` / …; paths relative to the
  // master file), assemble into one flat tree, then run the existing render path
  // (which structures it as an article or book per the master's `<meta type>`).
  //
  // P1 (#205): a BOOK builds to SEPARATE per-chapter pages by default — one
  // standalone HTML page per chapter at per-chapter URLs (publishBookPages, reusing
  // L1's renderChapter + the harvested registry, and C's chrome). `--single-page`
  // forces the retained whole-book-in-one-file mode (also L1's reference render);
  // `--separate-pages` forces separate (book-only). Articles are always single-page.
  const source = readInput(opts.input);
  const masterDir = dirname(resolve(opts.input));
  const embedResources = opts.embed ?? true;
  return withQuiet(opts.quiet, () => {
    // Assemble + number once via the shared render path. An explicit VFile (here, the master's path)
    // keeps file.data.enscribeRegistry reachable for the separate-pages publisher's registry harvest.
    // #402: assembler diagnostics join the document's message stream (the warn sink defaults to
    // file.message inside assembleAndNumber) instead of a bare console.warn — they reach all
    // three channels with the master's filename as provenance.
    // #453: thread the presentation flags (--theme/--toc/--chapter-nav) the same way `render`
    // does — `build` dropped them silently before. (A separate-pages book's theme is still
    // stripped downstream by extractBookPart, tracked as #452; the website path threads its own
    // theme, #452/#456. This closes the CLI-seam drop for the single-page book/article path.)
    const pipeOpts = applyPresentationFlags(
      { embedResources, assetsDir: masterDir, dslMode: standaloneDslMode(opts, embedResources) },
      opts,
    );
    // A document written in HTML (an `.html` file) is read by the reader of elements, and only the rendering stage
    // runs on its tree (notes/specs/ehtml-spelling.md, "Reading a document written in HTML"); its messages name lines
    // of the HTML file.
    // The read step (#944): it writes nothing, and it runs again with the files a fetch gave, when the document names
    // a file on the web (readFetching).
    const read = (given) => withQuiet(opts.quiet, () => {
      const html = isHtmlDocument(opts.input) ? readAndNumberHtml({ source, sourcePath: opts.input, pipeOpts, fileData: givenData(given) }) : null;
      return { html, ...(html ?? assembleAndNumber({ source, sourcePath: opts.input ?? 'input.emd', masterDir, pipeOpts, fileData: givenData(given) })) };
    });
    // What the build makes from what it read: a website, a book's pages, or one page.
    const buildFrom = ({ html, numbered, file, proc }) => {
    const isBook = file.data?.enscribeDocType === 'book';
    // #246/#278 — a website master builds to a DIR-PER-PAGE static site: walk the nav and render
    // each page independently (an article via processSync; a book-page via publishBookPages, nested
    // under its dir). The assemble + runSync above only served doc-type detection here; the website
    // emitter re-parses the master and reads each page from its own source. (Pre-#278 this was a
    // silent no-op — a website fell through to the single-page path and stringified an empty wrapper.)
    const isWebsite = file.data?.enscribeDocType === 'website';
    if (isWebsite) {
      // #402: the website builder reports each page's diagnostics through the seam as it
      // renders (channel 1 per page) and injects each page's own recap script (channel 3);
      // its warnings[] account (assembler/nav-level, site-scoped) keeps its console print.
      // #761: the site's read step is its whole build. It writes nothing: the builder's reports are held, and said
      // through the command's seam once the last read is done, which is the second when a page names a file on the
      // web (readFetching: fetched once for every page).
      const readSite = (given, note) => withQuiet(opts.quiet, () => {
        const held = holdReports();
        const built = buildStaticWebsite({
          masterSource: source,
          masterDir,
          defaultCss: readDefaultCss(),
          diagnostics: held,
          siteBaseUrl: opts.siteUrl ?? null,
          given,
          onRun: note,
        });
        return { ...built, held, given };
      });
      return thenOrNow(readFetching(readSite, { filesOf: (r) => r.held.files }), (built) => withQuiet(opts.quiet, () => {
        const { pages, files, editable, assets, siteAssets, warnings, site, held, given } = built;
        held.replay(diag);
        for (const w of warnings) console.warn(`enscribe build (website): ${w}`);
        return { mode: 'website', pages, files, editable, assets, siteAssets, copies: oneFileCopies(opts, site, pages, given) };
      }));
    }
    if (opts.siteUrl || opts.oneFile) throw new CliError('--site-url and --one-file apply to the build of a website');
    diag?.report(file);
    // #415 (channel 3): the document's diagnostics ride every emitted page — a separate-pages book is
    // one document split across pages, and any page is an entry point, so each carries the full stream.
    // Zero messages ⇒ zero bytes. (#465: the separate-pages recap is now computed AFTER publishBookPages,
    // inside the branch below, so it includes the late split-by / routing warnings too.)
    const separate = opts.pages === 'separate' || (opts.pages !== 'single' && isBook);
    if (separate) {
      if (!isBook) {
        throw new CliError('--separate-pages is a book-only build; this document is not a <meta type=book>');
      }
      // #465: publishBookPages produces LATE warnings AFTER the diagnostics seam above already reported
      // (diag.report, line 642) and captured (diagnosticsScript, line 646) the stream — resolveBookNavConfig's
      // split-by-deferred warning (paginated surface) and the onUnowned routing warning. Snapshot the
      // stream length so we can deliver just those late messages to ALL THREE channels afterwards.
      const beforeLate = file.messages.length;
      let pages;
      try {
        pages = publishBookPages({
          numbered, file, proc, defaultCss: readDefaultCss(),
          // #404: total ownership leaves one residual (a book-part id the projection did not emit
          // as a page — a structural anomaly). It degrades in-page per always-renders AND says so
          // through the seam; the invariant gate is the machine backstop.
          onUnowned: (anchor, owner) => file.message(
            `cross-page reference to "#${anchor}" — its owning page ("${owner}") was not emitted; the link stays in-page`,
            undefined, 'routing:unowned-anchor'),
        });
      } catch (e) {
        // A refusal from inside the build (a diagram with no static drawing under --dsl-mode static) is said with
        // what could not be built. Any other error passes on as it is, and the command's catch says it is a fault
        // (#918). A book with no part yet is no refusal: it is built as its cover (#931). (A missing chapter never reaches this — the
        // assembler emits its numbered placeholder marker, so the book still has chapters.)
        if (!(e instanceof Refusal)) throw e;
        throw new CliError(`could not build the separate-pages book: ${e.message}`);
      }
      // #465: deliver the late producers' messages — stderr (channel 1/2 via reportLate) + the per-page
      // recap (channel 3, recomputed over the full stream). Before this fix they reached NEITHER, so a
      // `<config split-by=none>` separate-pages build warned to no one.
      diag?.reportLate?.(file, beforeLate);
      const separateScript = diagnosticsScript(file.messages);
      if (separateScript) for (const [name, html] of pages) pages.set(name, html + separateScript);
      return { mode: 'separate', pages };
    }
    // #454: single-page (whole book / multi-file article) now shares the standalone document
    // shell with `render`/`import`/`import-jats` — doctype, <html>/<head>, inlined default.css,
    // and the <config theme-variant> stamp. Before, this branch emitted the pre-#395 headless
    // fragment (render itself went standalone-by-default a month later and build was never carried
    // along); the fragment is still available on demand via `--single-page --fragment`.
    // Title comes from the MASTER source: the assembled/numbered tree has had its <title> consumed
    // by the structural transforms (extractTitleFromTree(numbered) === '' for book AND article), so
    // extractDocumentTitle(source) is the route that works for both — matching doRender (cli.js:462).
    // wrapStandalone appends the diagnostics recap from file.messages itself, so the manual `+ script`
    // is dropped here (the separate-pages branch above still uses `script`).
    // An assembled-source (--emd) emit is deferred (#190): section titles live in `.content`, which
    // serializeCanonical does not round-trip.
    // Stringifying can report unknown tags after the initial diagnostics pass.
    const beforeStringify = file.messages.length;
    const fragment = String(proc.stringify(numbered, file));
    diag?.reportLate?.(file, beforeStringify);
    // An article written in HTML builds to its built file: the author's file with each compartment written in, which a
    // browser shows with no JavaScript (ehtml-spelling.md, "A built file"; reply 7, answer 1). It links Enscribe's
    // stylesheet, which the build writes beside it. A book written in HTML is not built so yet (STATUS.md).
    if (html && !isBook && !opts.fragment) {
      // The built file is the author's file: the flags that shape today's page do not reach it, and are refused (#414).
      const shaping = [['--css', opts.css], ['--title', opts.title], ['--theme', opts.theme], ['--toc', opts.toc],
        ['--embed or --no-embed', opts.embed], ['--dsl-mode', opts.dslMode]].filter(([, set]) => set !== undefined).map(([flag]) => flag);
      if (shaping.length) {
        throw new CliError(`${shaping.join(', ')} ${shaping.length === 1 ? 'does' : 'do'} not apply to the built file of an article written in HTML, which is the file as written: give --fragment for the page`);
      }
      const before = file.messages.length;
      if ((file.data?.[ENSCRIBE_CONFIG]?.get('theme') ?? 'default') !== 'default') {
        file.message('the built file shows the default theme: a theme set in the document is not written into a built file yet', undefined, 'built-file:theme');
      }
      const built = writeBuiltFile({ hast: html.hast, nodes: html.nodes, page: file.data[ENSCRIBE_PAGE_TREE] },
        { stylesheet: 'default.css', katexCss: KATEX_CDN_URL, fontsCss: DOCUMENT_FONTS_CDN_URL },
        { unwritable: (el, why) => file.message(`<${el.tagName}> is written into the built file, but a browser will not show it as Enscribe made it: ${why}`, el.position, 'built-file:unwritable') });
      diag?.reportLate?.(file, before);
      return { mode: 'single', html: built, beside: [['default.css', readDefaultCss()]] };
    }
    return {
      mode: 'single',
      html: wrapStandalone(fragment, opts, () => (html ? html.title : extractDocumentTitle(source)), file.messages, configThemeVariant(file)),
    };
    };
    // A website's main file is read here only to tell its kind: its pages are read by the site's own read step
    // (readSite, above), which fetches for them (#761).
    const fetches = (first) => first.file.data?.enscribeDocType !== 'website';
    return thenOrNow(readFetching(read, { fetches }), (r) => withQuiet(opts.quiet, () => buildFrom(r)));
  });
}

// Read the document for the JATS export, shared by lone-file + package modes: by the route `render`
// takes (runArticleFile — one parse, a master's children assembled, the document's strict mode, one
// run on one file; #576), to the post-pipeline tree (enscribeToJats consumes the tree, not HTML).
// Returns the tree, the run's file (its messages go to the seam after the export; delivery-modes.md
// §Diagnostics, "The JATS export") and the input dir (external asset srcs resolve against it,
// exactly as the pipeline's assetsDir does).
function readForExport(opts, given = null) {
  const src = readInput(opts.input);
  const inputDir = dirname(resolve(opts.input));
  const { tree, file } = runArticleFile({ value: src, path: opts.input, ...(given ? { data: givenData(given) } : {}) }, { assetsDir: inputDir });
  // What the exporter cannot export (a website, #246; a root that is none of article, book, book part,
  // #496) is refused in one line, by the exporter's own statement of it, before anything is written;
  // the run's messages are not reported (pipeline.md, Stage 4′, "the root").
  const refusal = jatsRefusal(tree);
  if (refusal) throw new CliError(`export-jats: ${refusal}`);
  return { tree, file, inputDir };
}

// A fresh asset collector for enscribeToJats's opts.assetPackage (#313). rewrite:true rewrites
// each external figure href to assets/<name> (the package deliverable); rewrite:false leaves
// hrefs as-authored but still records the external refs (so lone-file export can warn they dangle).
function makeAssetPackage(rewrite) {
  return { byName: new Map(), bySrc: new Map(), rewrite };
}

function doExportJats(opts, diag) {
  // #944, #611: the read runs again with the files a fetch gave, when the document names a file on the web.
  return thenOrNow(readFetching((given) => withQuiet(opts.quiet, () => readForExport(opts, given))), ({ tree, file }) => withQuiet(opts.quiet, () => {
    try {
      // Collect (do NOT rewrite) external refs so we can warn: in lone-file mode a
      // <graphic xlink:href="path"/> is a dangling reference — the bytes are not carried.
      const pkg = makeAssetPackage(false);
      const xml = enscribeToJats(tree, { assetPackage: pkg });
      if (pkg.byName.size > 0) {
        const list = [...pkg.byName.values()].join(', ');
        file.message(`${pkg.byName.size} external asset reference(s) will dangle in lone-file output (${list}); use --package -o <dir> to copy them into an assets/ package`,
          undefined, 'jats-export:dangling-asset');
      }
      return xml;
    } finally {
      // The export is a phase of its own: it ends with the clear a <config quiet> document gets at
      // the run's and the compiler's tails, so its own two events obey the document too.
      suppressMessagesIfQuiet(file);
      diag?.report(file);
    }
  }));
}

// #313 (JATS asset packaging): emit a self-contained JATS deliverable — <outdir>/<stem>.xml plus
// <outdir>/assets/ holding every external file-backed asset the document references, each figure's
// xlink:href rewritten to assets/<name>. Mirrors buildLiveFolder's mkdirSync + copyFileSync shape.
// Inline cases (inline SVG base64, DSL <preformat>, embedded base64 <data> assets) have no external
// file and are emitted unchanged. Returns a summary for the CLI to report.
function doExportJatsPackage(opts, diag) {
  if (!opts.output) {
    throw new CliError('export-jats --package needs an output directory (-o <dir>)');
  }
  return thenOrNow(readFetching((given) => withQuiet(opts.quiet, () => readForExport(opts, given))), ({ tree, file, inputDir }) => withQuiet(opts.quiet, () => {
    try {
      const outDir = resolve(opts.output);
      const pkg = makeAssetPackage(true);
      const xml = enscribeToJats(tree, { assetPackage: pkg });

      mkdirGuarded(outDir);
      // <stem>.xml from the input basename: strip any trailing dots, then the final extension
      // (so "doc.emd" → "doc", "doc.emd." → "doc", a stem-less name → the 'article' fallback).
      const stem = basename(opts.input).replace(/\.+$/, '').replace(/\.[^./\\]+$/, '');
      const xmlName = (stem || 'article') + '.xml';
      writeFileGuarded(join(outDir, xmlName), xml.endsWith('\n') ? xml : xml + '\n');   // #413: clean CliError on failure

      let copied = 0;
      const missing = [];
      if (pkg.byName.size > 0) {
        const assetsDir = join(outDir, 'assets');
        mkdirGuarded(assetsDir);
        // pkg.byName is name → the (input-relative) src; resolve against the input dir and copy.
        for (const [name, src] of pkg.byName) {
          try {
            copyFileSync(resolve(inputDir, src), join(assetsDir, name));
            copied++;
          } catch (e) {
            missing.push(src);
            file.message(`could not copy asset "${src}" (${readFailureReason(e)}); <graphic xlink:href="assets/${name}"> will dangle`,
              undefined, 'jats-export:asset-not-copied');
          }
        }
      }
      return { outDir, xmlName, referenced: pkg.byName.size, copied, missing };
    } finally {
      suppressMessagesIfQuiet(file);   // as in doExportJats
      diag?.report(file);
    }
  }));
}

/**
 * #626 (delivery-modes.md §"What travels with a document", §Mode: Static): a page built into a folder takes
 * the files it shows with it. Each file the pages show (their relative `src`s, in the body) is copied from
 * the document's folder to the pages' folder, at its one name, and said; each the document names that is
 * not there is said once; built into another folder, each file the pages link to that is not beside them
 * is said once, and a file outside the document's folder is said and not copied (it would land outside the
 * pages' folder). Built in the document's own folder, nothing is copied and every link already works.
 * An import's page does the same (#756); its own account says each picture that is not there, and the
 * pictures its file holds inside stand beside the page already, so for it `saysMissing` is off: of a file that
 * is not there, this step says nothing.
 * (The callers copy for a page written to a plain file, not to `-o /dev/stdout`.) (A built page bakes the files
 * the engine reads — its libraries, its tables' data, its included files — into itself.)
 * @param {string[]} pages - the HTML of the pages written.
 * @param {object} opts - the command's options (`input`, `quiet`, `output`).
 * @param {string} outDir - the folder the pages were written to.
 * @param {NodeJS.WritableStream} out
 * @param {{ saysMissing?: boolean }} [does]
 */
function placeShownFiles(pages, opts, outDir, out, { saysMissing = true } = {}) {
  const isFileOn = (path) => { try { return statSync(path).isFile(); } catch { return false; } };
  const existsOn = (path) => { try { statSync(path); return true; } catch { return false; } };
  const sourceDir = dirname(resolve(opts.input));
  const master = basename(opts.input);
  const elsewhere = resolve(outDir) !== sourceDir;
  // The file a page's name asks a browser for: its %-escapes read (`my%20plot.png` is `my plot.png`).
  const fileOf = (name) => { try { return decodeURIComponent(name); } catch { return name; } };
  const leavesFolder = (name) => { const to = relative(sourceDir, resolve(sourceDir, name)); return isAbsolute(to) || to === '..' || to.startsWith('../'); };
  const shown = [];
  const linked = [];
  const pdfs = new Map();
  for (const html of pages) {
    const names = pageFileNames(html);
    for (const name of names.shown) if (!shown.includes(name)) shown.push(name);
    for (const name of names.linked) if (!linked.includes(name)) linked.push(name);
    for (const [name, pdf] of names.pdfs) pdfs.set(name, pdf);
  }
  const copied = [];
  const made = [];
  const said = pdfSayings();
  const say = (m) => { if (!opts.quiet) console.warn(m); };
  for (const written of shown) {
    const name = fileOf(written);
    // A picture in PDF (#907, "A picture in PDF"): the page shows the SVG of the PDF, made beside the page, in another
    // folder or the document's own, which is this build's output. The PDF is the file the checks read.
    const pdf = pdfs.has(written) ? fileOf(pdfs.get(written)) : null;
    const from = resolve(sourceDir, pdf ?? name);
    if (!isFileOn(from)) { if (saysMissing) say(notThere(master, pdf ?? name)); continue; }
    if (!elsewhere && pdf === null) continue;
    if (leavesFolder(pdf ?? name)) { say(`${master} names ${pdf ?? name}, which is outside its folder: ${pdf ? 'its picture is not made' : 'it is not copied'} beside the page`); continue; }
    if (pdf !== null) { if (makePdfPicture(from, join(outDir, name), pdf, said)) made.push(name); continue; }
    mkdirGuarded(dirname(join(outDir, name)));
    copyFileGuarded(from, join(outDir, name));
    copied.push(name);
  }
  if (elsewhere) {
    for (const written of linked) {
      const name = fileOf(written);
      if (shown.includes(written) || existsOn(resolve(outDir, name))) continue;
      if (!saysMissing && !existsOn(resolve(sourceDir, name))) continue;
      say(existsOn(resolve(sourceDir, name))
        ? `the page links to ${name}, which is not beside it: the link works where that file sits beside the page`
        : `the page links to ${name}: ${FILE_NOT_FOUND}`);
    }
  }
  if (copied.length && !opts.quiet) {
    out.write(`Copied ${copied.length === 1 ? 'the file the page shows' : `the ${copied.length} files the page shows`} beside it: ${copied.join(', ')}.\n`);
  }
  if (made.length && !opts.quiet) out.write(`Made beside it the SVG the page shows of each picture in PDF: ${made.join(', ')}.\n`);
  for (const line of pdfLines(said)) say(line);
}

/**
 * A page written to standard output, or as a fragment, takes no files with it, so the SVG it shows of each picture in PDF
 * is made nowhere (#907, "A picture in PDF"): said once, naming each PDF.
 */
function sayPdfNotMade(pages, opts) {
  const pdfs = [...new Set(pages.flatMap((html) => [...pageFileNames(html).pdfs.values()]))];
  if (!pdfs.length || opts.quiet) return;
  console.warn(`the page shows ${pdfs.length === 1 ? 'a picture' : 'pictures'} in PDF by the SVG a build makes beside a page written to a file, `
    + `and ${opts.fragment ? 'a fragment' : 'a page written to standard output'} has none: ${pdfs.join(', ')}. Write the page to a file with -o to show ${pdfs.length === 1 ? 'it' : 'them'}`);
}

/** Whether a single page went to a plain file with `-o` (not stdout; not `-o /dev/stdout`, which is a
 *  link to whatever standard output is) as a whole page (not a `--fragment`): the case whose shown files
 *  are placed beside it (#626). */
function writtenToFile(opts) {
  if (!opts.output || opts.fragment) return false;
  try { return lstatSync(resolve(opts.output)).isFile(); } catch { return false; }
}

/** Write a command's result to `-o` file or to stdout (with a trailing newline). */
function emit(result, opts, out) {
  if (opts.output) {
    // #413 C1: map fs write failures to a clean CliError (one line, no raw stack) that names the
    // path AND the remedy — the same shape readInput() uses for the read side. Without this the raw
    // ENOENT/EACCES/EISDIR error would reach the top-level catch with Node's own words.
    writeFileGuarded(opts.output, result);   // #413: the shared guarded writer (was C1's inline map)
  } else {
    out.write(result.endsWith('\n') ? result : result + '\n');
  }
}

/**
 * What the command says when an error stops it, and the exit code, 1 (principles.md, "A refusal is one line; a
 * fault says it is one"; #579, #918). A refusal is one line. Any other error is a fault inside Enscribe: its line,
 * its message or else its kind, then one more that says so and where to report it, the package's `bugs` address.
 * ENSCRIBE_STACK=1, and no other value, adds the error's stack after them.
 */
function sayStopped(e, err, env) {
  err.write(`enscribe: ${e?.message || e?.name || String(e)}\n`);
  if (!(e instanceof Refusal)) {
    err.write(`enscribe: this is a fault inside Enscribe, not in your document. Please report it at ${PKG.bugs} with the command you ran; ENSCRIBE_STACK=1 shows where it happened.\n`);
  }
  if (env.ENSCRIBE_STACK === '1' && typeof e?.stack === 'string') err.write(`${e.stack}\n`);
  return 1;
}

/**
 * The CLI entry point. Returns a process exit code (0 success, 1 error), or for a command that fetches first (a
 * document naming a file on the web, #944) a Promise of one. An error that stops a command is said on `io.stderr` (sayStopped) and gives 1, on either path.
 * Writes results to `io.stdout` and diagnostics to `io.stderr`, and reads ENSCRIBE_STACK from `io.env` —
 * injectable so tests can drive it without spawning a process.
 *
 * @param {string[]} argv  arguments after the node executable + script (process.argv.slice(2))
 * @param {{ stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream, env?: Record<string, string> }} [io]
 * @returns {number | Promise<number>} exit code
 */
export function run(argv, io = {}) {
  const out = io.stdout ?? process.stdout;
  const err = io.stderr ?? process.stderr;
  const env = io.env ?? process.env;

  const [command, ...rest] = argv;

  // Top-level help / version (also when invoked with no arguments).
  if (command == null || command === '-h' || command === '--help' || command === 'help') {
    out.write(TOP_HELP);
    return 0;
  }
  if (command === '-v' || command === '--version' || command === 'version') {
    out.write(`${PKG.version}\n`);
    return 0;
  }

  try {
    switch (command) {
      case 'render': {
        const opts = parseCommandArgs(rest);
        if (opts.help) { out.write(RENDER_HELP); return 0; }
        if (opts.siteUrl || opts.oneFile) throw new CliError('--site-url and --one-file apply to `enscribe build` of a website');
        // --emit-css: print the default stylesheet and exit (audit W3 — the sheet the help
        // references must be obtainable). Needs no input document.
        if (opts.emitCss) { emit(readDefaultCss(), opts, out); return 0; }
        checkStandaloneFlags(opts);
        const diag = createDiagnostics({ quiet: opts.quiet, err });
        const rendered = doRender(opts, diag);
        // #133 / #413 L5 / #944: doRender returns a Promise only when URL <library src> or
        // <table src> sources need fetching; otherwise it is the rendered string (sync path).
        // #626: a page written to a file takes the files it shows with it (placeShownFiles).
        const written = (html) => {
          emit(html, opts, out);
          if (writtenToFile(opts)) placeShownFiles([html], opts, dirname(resolve(opts.output)), out);
          else sayPdfNotMade([html], opts);
          diag.summary();
          return 0;
        };
        if (rendered && typeof rendered.then === 'function') return rendered.then(written).catch((e) => sayStopped(e, err, env));
        return written(rendered);
      }
      case 'build': {
        const opts = parseCommandArgs(rest);
        if (opts.help) { out.write(BUILD_HELP); return 0; }
        // #454: --single-page now emits a standalone document (like render/import), so the shared
        // page-frame contradiction checks apply here too (--fragment + --css). The --fragment/--css/
        // --title flags shape the single-page document output; a separate-pages/website build is
        // inherently multi-file and ignores them (documented in BUILD_HELP).
        checkStandaloneFlags(opts);
        // #363: --assets selects the chrome asset-delivery mode (siblings | cdn | inlined). It is honored
        // only by --live and --single-file (the modes that admit it, delivery-modes.md §"Asset delivery").
        // A plain static build references sibling assets by construction, so the flag is rejected there.
        if (opts.assetDelivery && !opts.live && !opts.singleFile) {
          throw new CliError('--assets applies to --live or --single-file (a static build references sibling assets)');
        }
        if ((opts.siteUrl || opts.oneFile) && (opts.live || opts.singleFile)) {
          throw new CliError('--site-url and --one-file apply to the build of a website, not to --live or --single-file');
        }
        if (opts.assetDelivery === 'siblings' && opts.singleFile) {
          throw new CliError('--single-file --assets siblings is invalid (a single file has no siblings); use cdn or inlined');
        }
        // --single-file and --live read the document themselves (build-live.js): the command's own reader reads it
        // first, so no document, or a name that is not there, is said as every command says it (#918).
        if (opts.singleFile || opts.live) readInput(opts.input);
        // --single-file (delivery-modes.md §Mode: Single-file): emit ONE .html holding the document's
        // source exactly as written and, beside it, the files it reads and shows (#626); the chrome comes
        // from the web or is inlined. Editable iff the document is one file; a document kept in several
        // files opens read-only, and the build says so. Written to -o <file> or stdout, like the
        // ordinary single build. Its words say what it wrote (singleFileWords); each file not there, or
        // linked and not carried, is a warning, said once.
        if (opts.singleFile) {
          // #944: the page carries what the build fetched. The read step holds its warnings, said once the last read
          // is done (a read step writes nothing); the page shows its run's other messages when it is opened, so the
          // build says, of them, only the note of each address it fetched.
          const read = (given) => withQuiet(opts.quiet, () => {
            const said = [];
            const res = buildSingleFile({ master: opts.input, title: opts.title, edit: opts.edit, delivery: opts.assetDelivery, warn: (m) => said.push(m), given });
            return { ...res, said };
          });
          const written = (res) => {
            if (!opts.quiet) for (const m of res.said) console.warn(m);
            const notes = res.file?.messages.filter((m) => m.source === 'read' && m.ruleId === 'fetched') ?? [];
            if (notes.length) {
              const noted = new VFile({ path: res.file.path });
              noted.messages.push(...notes);
              const diag = createDiagnostics({ quiet: opts.quiet, err });
              diag.report(noted);
              diag.summary();
            }
            emit(res.html, opts, out);
            if (!opts.quiet && opts.output) {
              for (const line of singleFileWords(opts.output, res)) out.write(`${line}\n`);
            }
            return 0;
          };
          const built = readFetching(read, { filesOf: (r) => (r.file ? [r.file] : []) });
          if (typeof built?.then === 'function') return built.then(written).catch((e) => sayStopped(e, err, env));
          return written(built);
        }
        // --live (#215): generate a self-standing LIVE FOLDER (the engine renders the document client-
        // side; ?edit mounts the live edit loop). Copies the master + children + shell assets +
        // engine bundle into -o <dir> and writes the emitted shell. Works for a book OR an article
        // master (#216) — the emitted shell mounts via mountLiveShell, which dispatches by <meta type>.
        if (opts.live) {
          if (!opts.output) {
            throw new CliError('--live writes a live folder — give an output directory with -o <dir>');
          }
          const res = withQuiet(opts.quiet, () =>
            buildLiveFolder({ master: opts.input, outDir: opts.output, title: opts.title, edit: opts.edit, delivery: opts.assetDelivery }));
          if (!opts.quiet) out.write(`${liveFolderWords(opts.output, res)}\n`);
          return 0;
        }
        const diag = createDiagnostics({ quiet: opts.quiet, err });
        // #944: the build waits when the document names a file on the web, which it fetches first (readFetching).
        const written = (result) => {
          if (result.mode === 'single') {
            emit(result.html, opts, out);
            // The files a built file links, beside it: Enscribe's stylesheet (ehtml-spelling.md, "A built file"). A file
            // of that name that is not Enscribe's is the author's, and stays; a built file sent to standard output has
            // nothing beside it.
            for (const [name, text] of result.beside ?? []) {
              const at = writtenToFile(opts) ? join(dirname(resolve(opts.output)), name) : null;
              if (!at) { if (!opts.quiet) console.warn(`the built file links ${name}, which is not written when the file goes to standard output`); continue; }
              if (existsSync(at) && readFileSync(at, 'utf8') !== text) { if (!opts.quiet) console.warn(`${name} beside the built file is not Enscribe's: it was left as it is, and the built file links it`); continue; }
              writeFileGuarded(at, text);
            }
            if (writtenToFile(opts)) placeShownFiles([result.html], opts, dirname(resolve(opts.output)), out);   // #626
            else sayPdfNotMade([result.html], opts);
            diag.summary();
            return 0;
          }
          // Website (#278): a dir-per-page static site — many files, so -o is required. Each page's
          // output path nests (a page → <slug>/index.html, a book-page's chapters deeper), so mkdir
          // each parent. An editable site's engine lands at the dist root; co-located page assets travel with the
          // page; a central author assets/ (if present) copies once to the root.
          if (result.mode === 'website') {
            if (!opts.output) {
              throw new CliError('a website build writes many pages — give an output directory with -o <dir>');
            }
            for (const [rel, text] of [...result.pages, ...result.files, ...[...result.copies].map(([path, copy]) => [path, copy.html])]) {
              const dest = join(opts.output, rel);
              mkdirGuarded(dirname(dest));
              writeFileGuarded(dest, text);
            }
            // A page carries its stylesheet inside it and runs no engine: only a site whose pages can be edited holds
            // the engine and the editor (#719, #726).
            if (result.editable) copyShellAssets(opts.output, Object.values(EDITOR_FILES));
            const said = result.copies?.pdfSaid ?? pdfSayings();
            for (const a of result.assets) {
              const dest = join(opts.output, a.to);
              mkdirGuarded(dirname(dest));
              // A picture in PDF: its SVG is made, in place of a copy (#907).
              // Said by its path in the site's folder, so that two pages' files of one name stay two.
              if (a.pdf) makePdfPicture(a.from, dest, relative(dirname(resolve(opts.input)), a.from).split(sep).join('/'), said);
              else copyFileGuarded(a.from, dest);
            }
            if (!opts.quiet) for (const line of pdfLines(said)) console.warn(`enscribe build (website): ${line}`);
            // The site's own assets folder, as the build read it (#727): a link is copied as the file it points to, so the
            // icons and the picture a page names are files the built site holds.
            if (result.siteAssets) {
              const notCopied = copyFolderGuarded(result.siteAssets, join(opts.output, 'assets'));
              if (!opts.quiet) for (const { path, why } of notCopied) console.warn(`enscribe build (website): assets/${path} ${why}, so it was not copied`);
            }
            if (!opts.quiet) {
              out.write(`Wrote ${result.pages.size} website pages to ${opts.output}/ (home at root; ${result.assets.length} page assets)\n`);
              for (const [path, copy] of result.copies) {
                for (const line of singleFileWords(join(opts.output, path), copy)) out.write(`${line}\n`);
                out.write(`Its links to the site lead to ${opts.siteUrl}.\n`);
              }
              if (result.editable) out.write('The pages can be edited in the browser. For that, the source of each page is published beside it, with the files it reads. Everyone can read them, comments included.\n');
            }
            diag.summary();
            return 0;
          }
          // Separate-pages: write one standalone HTML file per chapter + index.html to
          // the output DIRECTORY (-o is a dir in this mode; N pages can't go to stdout).
          if (!opts.output) {
            throw new CliError('a separate-pages book build writes multiple files — give an output directory with -o <dir>');
          }
          mkdirGuarded(opts.output);
          for (const [name, html] of result.pages) {
            writeFileGuarded(join(opts.output, name), html);
          }
          if (!opts.quiet) out.write(result.pages.size === 1   // a book with no part yet: its cover alone (#931)
            ? `Wrote 1 page to ${opts.output}/ (index.html, the cover)\n`
            : `Wrote ${result.pages.size} pages to ${opts.output}/ (chapter pages + index.html)\n`);
          placeShownFiles([...result.pages.values()], opts, opts.output, out);   // #626
          diag.summary();
          return 0;
        };
        const built = doBuild(opts, diag);
        if (typeof built?.then === 'function') return built.then(written).catch((e) => sayStopped(e, err, env));
        return written(built);
      }
      case 'export-jats': {
        const opts = parseCommandArgs(rest);
        if (opts.help) { out.write(EXPORT_JATS_HELP); return 0; }
        // #576 / #496: the run's messages, and the exporter's own, reach the terminal through the seam.
        const diag = createDiagnostics({ quiet: opts.quiet, err });
        // #944: each waits when the document names a file on the web, which it fetches first (readFetching).
        const waits = (value, next) => (typeof value?.then === 'function' ? value.then(next).catch((e) => sayStopped(e, err, env)) : next(value));
        if (opts.package) {
          return waits(doExportJatsPackage(opts, diag), (r) => {
            if (!opts.quiet) {
              out.write(`Wrote ${join(r.outDir, r.xmlName)}${r.referenced ? ` + ${r.copied}/${r.referenced} asset(s) copied to assets/${r.missing.length ? ` (${r.missing.length} missing)` : ''}` : ' (no external assets)'}\n`);
            }
            diag.summary();
            return 0;
          });
        }
        return waits(doExportJats(opts, diag), (xml) => {
          emit(xml, opts, out);
          diag.summary();
          return 0;
        });
      }
      case 'export': {
        const opts = parseCommandArgs(rest);
        if (opts.help) { out.write(EXPORT_HELP); return 0; }
        const diag = createDiagnostics({ quiet: opts.quiet, err });
        const exported = doExport(opts, diag);   // #944: a Promise when the document names a file on the web
        const written = (text) => { emit(text, opts, out); diag.summary(); return 0; };
        if (typeof exported?.then === 'function') return exported.then(written).catch((e) => sayStopped(e, err, env));
        return written(exported);
      }
      case 'lift':
      case 'lower': {
        const opts = parseCommandArgs(rest);
        if (opts.help) { out.write(command === 'lift' ? LIFT_HELP : LOWER_HELP); return 0; }
        const diag = createDiagnostics({ quiet: opts.quiet, err });
        emit(doRewrite(command, opts, diag), opts, out);
        diag.summary();
        return 0;
      }
      case 'import-jats': {
        const opts = parseCommandArgs(rest);
        if (opts.help) { out.write(IMPORT_JATS_HELP); return 0; }
        checkStandaloneFlags(opts);
        const diag = createDiagnostics({ quiet: opts.quiet, err });
        const page = doImportJats(opts, diag);
        emit(page, opts, out);
        if (!opts.emd && writtenToFile(opts)) placeShownFiles([page], opts, dirname(resolve(opts.output)), out);   // #756
        else if (!opts.emd) sayPdfNotMade([page], opts);
        diag.summary();
        return 0;
      }
      case 'import': {
        const opts = parseCommandArgs(rest);
        if (opts.help) { out.write(IMPORT_HELP); return 0; }
        checkStandaloneFlags(opts);
        const diag = createDiagnostics({ quiet: opts.quiet, err });
        // The pictures the file holds are checked first, then written, then the output (#677): a run that stops there
        // leaves no picture, no folder it made and no output it made. What a page shows is copied after it, as a render's.
        const made = doImport(opts, diag);
        checkPictures(made.pictures);
        const written = [];
        try {
          writePictures(made.pictures, written);
          if (made.toFile && !made.outputThere) written.push(resolve(opts.output));
          emit(made.text, opts, out);
        } catch (e) {
          takeBack(written);
          throw e;
        }
        // The line goes where the render's goes, on standard output beside a file; on standard error when the
        // output itself is on standard output.
        sayPictures(made.pictures, opts, made.toFile ? out : err);
        if (!opts.emd && writtenToFile(opts)) placeShownFiles([made.text], opts, dirname(resolve(opts.output)), out, { saysMissing: false });   // #756
        else if (!opts.emd) sayPdfNotMade([made.text], opts);
        diag.summary();
        return 0;
      }
      default:
        err.write(`enscribe: unknown command '${command}'\n\n${TOP_HELP}`);
        return 1;
    }
  } catch (e) {
    return sayStopped(e, err, env);
  }
}
