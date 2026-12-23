# Real papers, imported

The papers in this folder were written and published by other authors. Enscribe's docs site shows each one as its authors published it, beside the page `enscribe import` makes of it (`notes/specs/documentation.md`, "Real papers, imported").

**The MIT licence of this repository does not cover this folder.** Each paper keeps its own licence, named below.

No test reads a paper in this folder as a test input, and no package published to npm holds it. `docs:check` imports each paper again, to check that its docs page is fresh.

## longevity

- **Paper:** "longevity: An R Package for Modelling Excess Lifetimes", by Léo R. Belzile. The R Journal, 2025. <https://journal.r-project.org/articles/RJ-2025-034/>
- **Licence:** "Text and figures are licensed under Creative Commons Attribution CC BY 4.0." (the article's page), <https://creativecommons.org/licenses/by/4.0/>. The journal adds that figures reused from other sources are not covered, and that their captions say "Figure from …". This paper has no such figure.
- **Downloaded:** 23 December 2026, from the R Journal's website repository, <https://github.com/rjournal/rjournal.github.io/tree/master/_articles/RJ-2025-034>, at commit 5ced842: `RJ-2025-034.Rmd`, `longevity.bib`, the folder `fig/`, and the published `RJ-2025-034.pdf`. They are in `source/`, unchanged.
- **Made here, each by a command:**
  - `source/RJ-2025-034.Rmd.pandoc.json`, Pandoc's tree of the paper: `node packages/cli/test/make-pandoc-trees.mjs samples/longevity/source/RJ-2025-034.Rmd`, or with every other stored tree, `node packages/cli/test/make-pandoc-trees.mjs`.
  - `paper.emd`, what `enscribe import --emd` writes from that tree: `node scripts/gen-samples.mjs`. The site shows it with the licence's notice at its top, which the site build adds (`node scripts/gen-samples.mjs --site`); the file itself does not hold the notice.
  - The docs page's two pictures, beside it in `docs-source/sample-longevity/`: `first-page.png`, the published PDF's first page, converted to a picture, and `after.png`, the first screen of Enscribe's page: `node scripts/gen-samples.mjs --pictures`.
