// What still keeps a document of the acceptance set from holding every check (#679; notes/specs/lift-lower-round-trip.md,
// "The acceptance set" and "The real papers"). The guard (import-readback.test.js) fails on a mark or a lost marker this
// file does not list, and on an entry that no longer holds, so the lists only shrink. The finish line's first point holds
// when FAULTS lists nothing.
//
// FAULTS: document → `marks`, each error mark its page shows, and `gone`, each marker gone from its page with no line,
// each with the issue that removes it, or, once no open issue does, its line of docs-gen/known-problems.json (knownProblem;
// notes/specs/documentation.md, "What translates").
// SAID: document → each marker gone from the page that a line of the run says without quoting it → the row whose line
// that is. Not a fault: the run says what took it.

import { knownProblem } from './known-problem.js';

export const FAULTS = {
  // A Quarto cell labelled as a listing (`lst-load`) loses its label (#900); a reference to a sub-figure a cell draws (#901).
  'packages/cli/test/fixtures/import-readback/real-papers/quarto/report.qmd': { marks: { '??xref: fig:load??': knownProblem('quarto-listing-label'), '??xref: fig:scatter-1??': knownProblem('quarto-panel-reference') } },
  // A table made by code has no element until code runs (#353; the run says why).
  'packages/cli/test/fixtures/import-readback/real-papers/rmarkdown/paper.Rmd': { marks: { '??xref: tab:rates??': '#353' } },
  // A listing's caption (`lstlisting`, `caption={…}`) is lost; the run's line does not name it (#903).
  'packages/cli/test/fixtures/import-readback/real-papers/latex/paper.tex': { gone: { CCL1: knownProblem('latex-listing-caption') } },
  // A label on a list item is lost, so the reference to the item finds nothing (#902).
  'packages/cli/test/fixtures/import-readback/real-papers/latex/report.tex': { marks: { '??xref: item:one??': knownProblem('latex-list-item-label') } },
  // A hand-typed reference list: its citation finds no work (#750).
  'packages/cli/test/fixtures/import-readback/real-papers/latex/journal.tex': { marks: { '??cite: newton1701??': '#750' } },
};

export const SAID = {
  // An author's affiliations, given in a map; the picture's `fig-alt`, among the image's attributes (#693 reads it); a
  // passage for print only.
  'packages/cli/test/fixtures/import-readback/real-papers/quarto-project/paper.qmd': { AFFQ1: 'meta-author-map', AFFQ2: 'meta-author-map', ALTQ1: 'figure-image-attributes', PVQ1: 'quarto-passage-left-out' },
  // The caption of an environment Enscribe does not read (`algorithm`).
  'packages/cli/test/fixtures/import-readback/real-papers/latex/paper.tex': { ALL1: 'latex-skipped-environment' },
  // A figure's short caption, for a list of figures.
  'packages/cli/test/fixtures/import-readback/real-papers/latex/report.tex': { SHR2: 'figure-short-caption' },
};
