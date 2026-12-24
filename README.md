<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/enscribe-wordmark-light.svg">
    <img alt="Enscribe" src="brand/enscribe-wordmark.svg" width="480">
  </picture>
</h1>

[![tests](https://github.com/enscribejs/enscribe/actions/workflows/test.yml/badge.svg)](https://github.com/enscribejs/enscribe/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/%40enscribejs%2Fenscribe?label=%40enscribejs%2Fenscribe)](https://www.npmjs.com/package/@enscribejs/enscribe)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<!-- BEGIN made from the home page, docs-source/home/index.emd, by npm run docs:gen. Edit the words there, not here: this part is written again from the home page, and an edit made here is lost. -->

Enscribe is a new concept in document authoring and publishing: auto-rendering, source-based authoring in an app everyone already has—the web browser.

It isn't another Markdown flavor or another app. Instead, Enscribe leverages HTML-style tags, Markdown, LaTeX math, and other tools, enabling them to work together seamlessly and intuitively. Authors write plain text in a simple syntax that produces Rich Documents—formal, structured, academic, and technical writing that includes features such as:

* Headings
* Text formatting
* Lists
* Citations
* Footnotes
* Numbering
* Cross-references
* Captions
* Tables
* Equations
* Drawings[^1]
* External artifacts (data, images, code files, etc.)[^2]

## Why not just HTML or Markdown?

HTML lets you write documents including many of these features which can render immediately in a browser. But HTML is demanding to write by hand, and doesn't natively support all important features.

Markdown greatly simplifies the writing process. But Markdown needs to be compiled to another format (HTML, MS Word, etc.) in order to view it as a finished document. Furthermore, to compensate for the features left out of Markdown, a myriad of Markdown "flavors" have emerged to add them back using idiosyncratic syntax that isn't shared across systems. And these documents still need to be compiled.

## What Enscribe does differently

Enscribe lets you author documents in a familiar, intuitive tag-based syntax that is almost as simple as Markdown and entirely self-consistent. An Enscribe document is a "live" HTML file: double-click it, and it opens in your browser, where you can read it, edit it, and save it. The browser is the only app you need.

If you prefer your own text editor, you can also keep the document as a plain .emd "source" file and turn it into a page with one command.

How does Enscribe compare with Quarto, R Markdown, Jupyter, Typst, MyST, LaTeX, Word and Stencila? See [Why not just use X?][compare].

## What works today, and what is coming

Enscribe supports a growing list of features and will eventually run code inside the document.[^3] Most everyday Markdown works too. You can import documents you already have from MS Word, LaTeX, Quarto, R Markdown, and JATS, and Enscribe faithfully exports to major formats such as LaTeX, Quarto, JATS, BITS, and MS Word.[^4]

## Where to start

Read more details in the [authoring guide][authoring-guide], or [try it now!][try-it].

If you try Enscribe, you can say what you think, or ask a question, in [the project's Discussions](https://github.com/enscribejs/enscribe/discussions).

[^1]: Diagrams in Mermaid and music in ABC notation are drawn today; other drawing languages are planned. [What works today][what-works].

[^2]: Showing code kept in a file of its own is planned; today a listing's code is written in the document. [What works today][what-works].

[^3]: Running code inside a document is planned, not built yet. [What works today][what-works].

[^4]: Import from Word works today. Export to Word is planned: today Enscribe exports to Quarto, LaTeX and JATS, and to BITS for a book. [What works today][what-works].

<!-- The site's pages, for links in the words above and in the rest of this file: write [words][page name]. Their addresses are made from the address the docs build is given (--site-url, in the root package.json's build:site script). -->

[home]: https://enscribe.org/

[authoring-guide]: https://enscribe.org/usage/authoring-guide/

[html-documents]: https://enscribe.org/usage/html-documents/

[theming]: https://enscribe.org/usage/theming/

[enscribe-vocabulary]: https://enscribe.org/usage/enscribe-vocabulary/

[ehtml]: https://enscribe.org/usage/ehtml/

[bring-your-document]: https://enscribe.org/import-and-export/bring-your-document/

[import-export]: https://enscribe.org/import-and-export/import-export/

[interchange]: https://enscribe.org/import-and-export/interchange/

[jats]: https://enscribe.org/import-and-export/jats/

[sample-longevity]: https://enscribe.org/import-and-export/sample-longevity/

[try-it]: https://enscribe.org/try-it/

[compare]: https://enscribe.org/about/compare/

[what-works]: https://enscribe.org/about/what-works/

[design]: https://enscribe.org/about/design/

[contributors]: https://enscribe.org/about/contributors/

<!-- END made from the home page -->

## Install

```sh
npm install -g @enscribejs/cli      # the enscribe command (Node.js 22.12 or later)
npm install @enscribejs/enscribe    # the library, for a Node or browser project
```

To import Word, Quarto, R Markdown or LaTeX, or to export Quarto or LaTeX, the command also needs [Pandoc](https://pandoc.org/installing.html) 3.10 or later on your PATH.

In a browser, Enscribe needs Safari 16.4 or later, or a current Chrome, Edge or Firefox: a library it is built on uses a kind of text pattern (a regular-expression lookbehind) that older browsers cannot read.

The documentation is on [the project's site][home]. Installing from the repository, the project's status, its goals and where to start reading are on its page [For Contributors][contributors].

## License

MIT License. See [`LICENSE`](LICENSE) for details.
