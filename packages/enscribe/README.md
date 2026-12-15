# enscribe

The headline Enscribe library: the eHTML **core** foundation, the shorthand
**parser** (a remark plugin), and the **interpreter** that compiles `enscribeTag`
mdast nodes into a self-contained eHTML string. (Formerly published as
three packages — `@enscribejs/core`, `@enscribejs/remark`, and
`@enscribejs/interpreter` — now consolidated here.)

## Entry points

- `@enscribejs/enscribe` — the interpreter entry (`enscribeInterpreter`,
  `buildEnscribePipeline`, the structural plugins, `liftToCanonicalMdast`, …).
  This is the main entry (`"."`).
- `@enscribejs/enscribe/parser` — the shorthand parser (the default-exported remark plugin);
  `@enscribejs/enscribe/parser/recursive-content` is the recursive-content transform.
- `@enscribejs/enscribe/core/*` — the inward-pointing shared foundation (tag factories,
  registries, walkers, attribute mapping), available as per-module subpaths
  (e.g. `@enscribejs/enscribe/core/tag`, `@enscribejs/enscribe/core/map-attributes`).
- `@enscribejs/enscribe/browser` — the browser façade bundle (`render` / `renderInto` /
  `executeAssets`), already built.
- `@enscribejs/enscribe/default.css` — the eHTML display stylesheet (for browser viewing;
  it is not emitted by the interpreter).

## Usage (Node)

```sh
npm install @enscribejs/enscribe unified remark-parse
```

The first two examples load `unified` and `remark-parse` as well as the library, so they are
installed with it. The one-call helper below needs only the library.

```js
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { enscribeInterpreter } from '@enscribejs/enscribe';

const result = await unified()
  .use(remarkParse)
  .use(enscribeInterpreter)
  .process(source);

console.log(String(result)); // HTML string
```

The interpreter registers Enscribe's parser itself, after remark-math and
remark-gfm, in the order it needs. Do not add `remarkEnscribe` as well: the
interpreter refuses that setup with a message saying so. To parse without
rendering, use the parser the interpreter uses, handed the vocabulary's facts (so
that a line holding only a tag that sits in a line of text, such as
`<b | Warning.>`, is a paragraph, as it is when the document renders):

```js
import { languageParser } from '@enscribejs/enscribe';
const tree = unified().use(remarkParse).use(languageParser()).parse(source);
```

`enscribeParser()` from `@enscribejs/enscribe/parser` is the same parser without
the vocabulary: there every tag that fills its line is a block.

Or the one-call helper:

```js
import { buildEnscribePipeline } from '@enscribejs/enscribe';
const html = String(buildEnscribePipeline({ embedResources: true }).processSync(source));
```

Options: `katexCss`, `hoverPreviewMode`, `assetsDir`, `embedResources`,
`dslMode`, `toc`, `theme`. See
[`notes/specs/interpreter.md`](https://github.com/enscribejs/enscribe/blob/main/notes/specs/interpreter.md) §12 for details.

## Layout

- `src/core/` — the shared foundation (was `@enscribejs/core`).
- `src/parser/` — the shorthand parser (was `@enscribejs/remark`), with the parser its
  Peggy grammar compiles to in `src/parser/generated/`. The grammar is in the
  [repository](https://github.com/enscribejs/enscribe/tree/main/packages/enscribe/grammar).
- `src/interpreter/` — the mdast → HTML interpreter and its bundled assets
  (was `@enscribejs/interpreter`).

## Documentation

- [`STATUS.md`](https://github.com/enscribejs/enscribe/blob/main/STATUS.md) — current project state.
- [`notes/specs/interpreter.md`](https://github.com/enscribejs/enscribe/blob/main/notes/specs/interpreter.md) — interpreter
  architecture: plugin chain, handler dispatch, schema dispatch, asset
  injection, error handling.
- [`notes/specs/pipeline.md`](https://github.com/enscribejs/enscribe/blob/main/notes/specs/pipeline.md) — pipeline stages,
  ordering, dependencies, data-flow examples.
- Open work — [GitHub Issues](https://github.com/enscribejs/enscribe/issues);
  [`ROADMAP.md`](https://github.com/enscribejs/enscribe/blob/main/ROADMAP.md) — the phase plan and release targets.
