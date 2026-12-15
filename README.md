# Enscribe

[![tests](https://github.com/enscribejs/enscribe/actions/workflows/test.yml/badge.svg)](https://github.com/enscribejs/enscribe/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/%40enscribejs%2Fenscribe?label=%40enscribejs%2Fenscribe)](https://www.npmjs.com/package/@enscribejs/enscribe)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An academic publishing system that uses HTML+CSS+JS as its substrate and a shorthand authoring syntax on top — combining the simplicity of markdown with the expressiveness needed for scholarly work.

**📖 [Documentation site](https://enscribejs.github.io/enscribe/)** — guides, the authoring reference, and worked examples.
**✏️ [Try it live](https://enscribejs.github.io/enscribe/live/?page=try-it&edit)** — the in-browser playground, editor open: type enscribe, watch it render.

<!-- #394 release: these two links move to enscribe.org when the DNS lands; the github.io URLs are what resolves today. -->

## Motto

> Not re-inventing the wheel. Re-discovering the wheel.

In this case, HTML is the wheel.

## If you write academic documents

You already have a tool for this, and you already know its cost.

If you write in **LaTeX**, you have power and precision — and a compile step that fails on a stray brace, an error message that points three lines from the real problem, and a syntax that a co-author who doesn't already know it cannot touch.

If you write in **Quarto, RMarkdown, or Bookdown**, you started with markdown's ease — and then needed citations, cross-references, numbered figures, callouts, and watched the clean syntax accrete curly-brace attributes and fenced-div directives, each flavor incompatible with the next, each its own toolchain.

If you write in **Word**, everything is visible and nothing is structured — equation editors fight you, numbering renumbers itself wrong, and the document has no clean path into the scholarly publishing pipeline at all.

All three share one assumption: the rich, finished document is something you *compile to* or *export to*. But the renderer for rich, structured documents already exists, runs on every device, and needs nothing installed — the web browser. HTML is a mature, semantic document format. What's missing isn't the renderer. It's a way to *write* HTML that doesn't make you quit. That's what enscribe is.

## The idea in one paragraph

Markdown's success comes from a simple bargain: a small set of typing conventions that map cleanly onto HTML. For academic writing, that bargain breaks down — citations, cross-references, figure numbering, theorems, and structured sections all require extensions, and every project that has tried to add them (RMarkdown, Bookdown, Quarto, Pandoc filters) has invented its own incompatible flavor. Meanwhile, HTML+CSS+JS is already a complete, universally supported typesetting system. Enscribe proposes that the right move isn't another markdown extension — it's a rigorous set of HTML conventions for academic content, plus a uniform shorthand for authoring them that's easier on the fingers than raw HTML.

## Why HTML?

HTML+CSS+JS already does most of what academic typesetting needs. It's universally rendered (every browser, every platform). It's exportable to nearly anything via existing tools (Pandoc going *outward* from HTML is mature and reliable). It composes — every JS library, every CSS framework, every web component slots in. The only things HTML lacks are (1) a standard vocabulary for academic semantics like citations and cross-references, and (2) an authoring syntax that doesn't make humans want to quit. Enscribe adds both.

## Why no compiler?

Every other document system ships a compiler you run at a command line or inside special software. Enscribe doesn't. The browser is the only document substrate that's a renderer, a compute environment, an interactive runtime, and already on every machine — all at once. LaTeX, Quarto, RMarkdown, and Typst each bolt a compiler plus a viewer onto a format; Enscribe declines to build either and rides the one everyone already has.

## What enscribe is, in two layers

**Enscribe HTML (eHTML) — Semantic HTML for academic publishing.** A defined set of HTML elements, custom elements, and `data-*` attributes that express the semantics academic documents need: numbered sections, lists, captioned figures, citations, cross-references, footnotes and margin notes, appendices, theorems, embedded DSLs (LaTeX math, ABC music, Mermaid diagrams, CSV tables). HTML supplies the real element where one exists (a list is `<ul>`/`<ol>`/`<li>`); a class plus `data-*` carries the academic semantics HTML cannot name. This layer is independently valuable — you can author it directly if you want, and any tool that produces enscribe-conformant HTML benefits from the rest of the ecosystem.

**The Enscribe shorthand — the authoring syntax.** A compact syntax that translates losslessly into eHTML. It comes in two registers:

- *Markdown-like shorthand* for casual prose. Markdown's headings, emphasis, lists and fenced code work as you type them. A link is written `<a https://example.org | the words>`, and an address typed in the text is a link; Markdown's own `[words](address)` is not read, and prints as typed.

- *Tag shorthand* for anything that needs attributes, identifiers, or academic semantics. The form is `<tag #id .class attr=value | content>` — attributes first, then a pipe, then content — read as "tag with these attributes containing this content." Tags don't require explicit closing — like LaTeX's `\section{}`, a new peer-level tag implicitly ends the previous one.

Both registers compile to the same eHTML.

## A taste

```
## Introduction

This claim is supported by recent work <cite smith2023, jones2024>.

<figure #fig:elephant .wrap align=right src=elephant.jpg |
  An adult African elephant, photographed in Tanzania.>

See <ref @fig:elephant> for context.

## Methods

We followed the protocol described in <cite jones2024>.

<data>
<library format=bibtex |
@article{smith2023, author={Smith, Jane}, title={Elephants and Ecosystems}, journal={Nature}, year={2023}}
@article{jones2024, author={Jones, Kwame}, title={Megafauna and Climate}, journal={Science}, year={2024}}
>
</data>
```

Standard markdown headings carry the prose structure; tag shorthand is reached for only where academic semantics need it — here, a citation, a captioned and identified figure, a cross-reference to that figure, and a small bibliography (the `<data>`/`<library>` block) the citations resolve against. Referenceable elements take a typed colon-id (`#fig:elephant`), so a reference names both the kind of target and the target itself. The whole example is self-contained: it compiles to standard, semantic HTML that any browser can render and any converter can process, with the citations, cross-reference, and figure all resolving from the source above.

## Status

**enscribe is released and usable today.** The shorthand parser, the interpreter, and the eHTML vocabulary all exist and are tested, and a set of example documents demonstrates the system end to end — sections, lists, citations (with external `<library src>` sources), cross-references, figures, math, code, tables, footnotes and margin notes, and article appendices all render to self-contained HTML, with strict mode, an authoring coverage gallery, and a full documentation site to match. It also ships bidirectional JATS conversion (export *and* import), a client-side browser library, and the `enscribe` command-line tool.

The implementation is built on the [unified](https://unifiedjs.com/) ecosystem (remark/rehype), replacing earlier regex-based prototypes. See [`STATUS.md`](STATUS.md) for the capability checklist (what works today), [`DESIGN.md`](DESIGN.md) for the design rationale, and [`notes/specs/`](notes/specs/) for the architecture. The full documentation site — guides, an authoring reference, and an in-browser playground — is deployed at [enscribejs.github.io/enscribe](https://enscribejs.github.io/enscribe/); it is authored in [`docs-source/`](docs-source/) and built with `npm run build:site-all` (the output directory is gitignored).

Found a bug, or want a feature? Open an issue at [github.com/enscribejs/enscribe/issues](https://github.com/enscribejs/enscribe/issues) — that is where all open work lives.

## Install

enscribe ships as three npm packages: **`@enscribejs/enscribe`** (the library — the shorthand parser and the interpreter), **`@enscribejs/cli`** (the `enscribe` command), and **`@enscribejs/ehtml`** (the eHTML vocabulary as data, which the library depends on and pulls in automatically). Install the library and, for the command line, the CLI:

```sh
# The library, for use in a Node or browser project:
npm install @enscribejs/enscribe

# The command-line tool (Node.js 22 or later), to render and convert .emd documents:
npm install -g @enscribejs/cli
enscribe render document.emd > document.html
```

To import or export Quarto, R Markdown or LaTeX, the command also needs [Pandoc](https://pandoc.org/installing.html) 3.10 or later on your PATH. [Bring your own document](https://enscribejs.github.io/enscribe/import-and-export/bring-your-document/) takes one of your files from import to a live page you can edit.

In a browser, Enscribe needs Safari 16.4 or later, or a current Chrome, Edge or Firefox: a library it is built on uses a kind of text pattern (a regular-expression lookbehind) that older browsers cannot read.

The `enscribe` command covers `render`, `build` (a document split across files, and live pages), `export-jats`, `export` (to Quarto or LaTeX, through Pandoc), `import-jats`, `import` (LaTeX, Quarto, R Markdown, DOCX and the other formats Pandoc reads), `lift`, and `lower`. `enscribe --help` lists them, and `enscribe <command> --help` says what each takes.

### From the repository, for contributors

```sh
git clone https://github.com/enscribejs/enscribe.git
cd enscribe
npm ci
npm install -g ./packages/cli
```

The last line links the `enscribe` command to the clone, so the clone must stay where it is.

## Reading order

The project has accumulated enough documentation that knowing where to start matters. See the [Reading order section in `CONTRIBUTING.md`](CONTRIBUTING.md#reading-order-for-newcomers) for a guided path through the spec and implementation docs.

## Project goals

Enscribe's purpose, in four parts:

1. **Specify** a complete vocabulary of HTML conventions for academic publishing (eHTML).
2. **Author** that vocabulary efficiently via a uniform shorthand (the Enscribe shorthand).
3. **Build** the smallest possible reference implementation by leveraging existing parser infrastructure rather than reinventing it.
4. **Demonstrate** that a working academic document — sections, citations, cross-references, figures, math, code — can round-trip from enscribe source through HTML to PDF and other formats using only off-the-shelf tools downstream.

Goals 1 through 3 are achieved; goal 4 is demonstrated for HTML output and for bidirectional JATS conversion, with Pandoc handling other downstream targets. See [`STATUS.md`](STATUS.md) for detail.

## Non-goals

- Replacing markdown for the things markdown already does well.
- Replacing LaTeX for math typesetting (we delegate to KaTeX/MathJax).
- Building a parser from scratch (we delegate to the unified ecosystem).
- Inventing yet another markdown flavor with its own bespoke extensions.

## License

MIT License. See [`LICENSE`](LICENSE) for details.
