// Test runner for the interpreter suites of the `enscribe` package. Each test
// module exports a `run()` function that throws on assertion failure. We call
// them in sequence and report a summary. (The core and parser suites are
// self-executing files invoked directly by the package `test` script.)

import { run as runConfigDiscovery } from './plugins/config-discovery.test.js';
import { run as runDocType } from './plugins/doc-type.test.js';
import { run as runArticleStructuring } from './plugins/article-structuring.test.js';
import { run as runWebsiteStructuring } from './plugins/website-structuring.test.js';
import { run as runSectionNesting } from './plugins/section-nesting.test.js';
import { run as runHeadingLevels } from './plugins/heading-levels.test.js';
import { run as runContentModel } from './plugins/content-model.test.js';
import { run as runListOneShape } from './list-one-shape.test.js';
import { run as runNumbering } from './plugins/numbering.test.js';
import { run as runXrefResolution } from './plugins/xref-resolution.test.js';
import { run as runXrefFormatNumber } from './xref-format-number.test.js';
import { run as runXrefOwnWords } from './xref-own-words.test.js';
import { run as runNestedLinks } from './nested-links.test.js';
import { run as runFigureHandler } from './handlers/figure.test.js';
import { run as runDiagramError } from './handlers/diagram-error.test.js';
import { run as runDiagramFigure } from './diagram-figure.test.js';
import { run as runMathHandler } from './handlers/math.test.js';
import { run as runXrefHandler } from './handlers/xref.test.js';
import { run as runCodeBlockHandler } from './handlers/code-block.test.js';
import { run as runInlineCodeHandler } from './handlers/inline-code.test.js';
import { run as runTableHandler } from './handlers/table.test.js';
import { run as runKatexCss } from './katex-css.test.js';
import { run as runCaseTransformGuard } from './case-transform-guard.test.js';
import { run as runInterpretPlugin } from './interpret-plugin.test.js';
import { run as runRegistry } from './lib/registry.test.js';
import { run as runWalkNormalize } from './lib/walk-normalize.test.js';
import { run as runAstHelpers } from './lib/ast-helpers.test.js';
import { run as runConfigSourceEdit } from './lib/config-source-edit.test.js';
import { run as runCiteItems } from './lib/cite-items.test.js';
import { run as runCiteProseTypography } from './cite-prose-typography.test.js';
import { run as runCiteMarkAfter } from './cite-mark-after.test.js';
import { run as runNotes } from './plugins/notes.test.js';
import { run as runNotePlacement } from './plugins/note-placement.test.js';
import { run as runNoteHomelessHome } from './note-homeless-home.test.js';
import { run as runLibraryLoad } from './plugins/library-load.test.js';
import { run as runCitationJsInPart } from './citation-js-in-part.test.js';
import { run as runReadFailure } from './read-failure.test.js';
import { run as runFileNotFound } from './file-not-found.test.js';
import { run as runEmptyBook } from './empty-book.test.js';
import { run as runAssetLoad } from './plugins/asset-load.test.js';
import { run as runSrcRebase } from './plugins/src-rebase.test.js';
import { run as runAssetWarnings } from './plugins/asset-warnings.test.js';
import { run as runAssetCells } from './asset-cells.test.js';
import { run as runHtmlTableSkips } from './plugins/html-table-skips.test.js';
import { run as runHtmlReaderReadings } from './html-reader-readings.test.js';
import { run as runDataTableRead } from './data-table-read.test.js';
import { run as runCellLine } from './cell-line.test.js';
import { run as runEhtmlSameTree } from './ehtml-same-tree.test.js';
import { run as runEhtmlParagraphBlock } from './ehtml-paragraph-block.test.js';
import { run as runHtmlNameWhole } from './html-name-whole.test.js';
import { run as runEhtmlBookWords } from './ehtml-book-words.test.js';
import { run as runEhtmlPieces } from './ehtml-pieces.test.js';
import { run as runEhtmlCompartments } from './ehtml-compartments.test.js';
import { run as runEhtmlLoose } from './ehtml-loose.test.js';
import { run as runEhtmlLinkNeutral } from './ehtml-link-neutral.test.js';
import { run as runEhtmlReaderEdges } from './ehtml-reader-edges.test.js';
import { run as runMessagesNameNodes } from './messages-name-nodes.test.js';
import { run as runTitleBlock } from './title-block.test.js';
import { run as runEhtmlBuiltFile } from './ehtml-built-file.test.js';
import { run as runDataTableCaption } from './data-table-caption.test.js';
import { run as runCitationStyleNames } from './citation-style-names.test.js';
import { run as runCitationNumbering } from './citation-numbering.test.js';
import { run as runNarrativeNumbered } from './narrative-numbered.test.js';
import { run as runCitationStyleFile } from './citation-style-file.test.js';
import { run as runExhibitCaptionFirst } from './exhibit-caption-first.test.js';
import { run as runPlaceLinks } from './place-links.test.js';
import { run as runMinipageTableCells } from './minipage-table-cells.test.js';
import { run as runCsvField } from './csv-field.test.js';
import { run as runCiteResolution } from './plugins/cite-resolution.test.js';
import { run as runMinipageCites } from './plugins/minipage-cites.test.js';
import { run as runMinipageConfig } from './plugins/minipage-config.test.js';
import { run as runBibliography } from './plugins/bibliography.test.js';
import { run as runCiteHandler } from './handlers/cite.test.js';
import { run as runNormalizeToCanonical } from './plugins/normalize-to-canonical.test.js';
import { run as runRegistryDsl } from './dsl/registry.test.js';
import { run as runCdnVersions } from './cdn-versions.test.js';
import { run as runBundleLoad } from './bundle-load.test.js';
import { run as runRawHtmlComments } from './raw-html-comments.test.js';
import { run as runSameLineLongForm } from './same-line-long-form.test.js';
import { run as runPipeShortcut } from './pipe-shortcut.test.js';
import { run as runTagEnds } from './tag-ends.test.js';
import { run as runMathNoSettings } from './math-no-settings.test.js';
import { run as runCodeSignSettings } from './code-sign-settings.test.js';
import { run as runDisplayInALine } from './display-in-a-line.test.js';
import { run as runNestedNavGroup } from './nested-nav-group.test.js';
import { run as runSvgContent } from './svg-content.test.js';
import { run as runLinksImages } from './links-images.test.js';
import { run as runAddresses } from './addresses.test.js';
import { run as runIntegration } from './integration.test.js';
import { run as runIdScoping } from './id-scoping.test.js';
import { run as runToc } from './lib/toc.test.js';
import { run as runTheme } from './lib/theme.test.js';
import { run as runSidenotes } from './lib/sidenotes.test.js';
import { run as runConfigOptionsDoc } from './lib/config-options-doc.test.js';
import { run as runFeaturedElements } from './lib/featured-elements.test.js';
import { run as runBookRegions } from './lib/book-regions.test.js';
import { run as runArticleAppendices } from './article-appendices.test.js';
import { run as runBookPartType } from './book-part-type.test.js';
import { run as runLongFormAtref } from './long-form-atref.test.js';
import { run as runIdentifierAt } from './identifier-at.test.js';
import { run as runNoteMargin } from './note-margin.test.js';
import { run as runSidenoteParserSafety } from './sidenote-parser-safety.test.js';
import { run as runLibrarySrc } from './library-src.test.js';
import { run as runLibraryBadEntry } from './library-bad-entry.test.js';
import { run as runBibliographyCitedWorks } from './bibliography-cited-works.test.js';
import { run as runBibliographyInPlace } from './bibliography-in-place.test.js';
import { run as runChapterNav } from './lib/chapter-nav.test.js';
import { run as runCoverReadingOrder } from './cover-reading-order.test.js';
import { run as runConfigOptions } from './config-options.test.js';
import { run as runMapAttributes } from './map-attributes.test.js';
import { run as runDslRegistry } from './dsl-registry.test.js';
import { run as runHostAcceptSets } from './lib/host-accept-sets.test.js';
import { run as runMathEnvironments } from './math-environments.test.js';
import { run as runIdPrefix } from './id-prefix.test.js';
import { run as runHtmlNames } from './html-names.test.js';
import { run as runShorthandExpansions } from './lib/shorthand-expansions.test.js';
import { run as runHtmlTableCells } from './plugins/html-table-cells.test.js';
import { run as runSmartTypography } from './smart-typography.test.js';
import { run as runBrowserMemo } from './browser-memo.test.js';
import { run as runMasterDocumentBrowser } from './master-document-browser.test.js';
import { run as runInclude } from './include.test.js';
import { run as runIncludeLoops } from './include-loops.test.js';
import { run as runAssemblyReads } from './assembly-reads.test.js';
import { run as runMessageFile } from './message-file.test.js';
import { run as runLiveReads } from './live-reads.test.js';
import { run as runRenderParity } from './render-parity.test.js';
import { run as runCrossPageLinks } from './cross-page-links.test.js';
import { run as runRenderChapterParity } from './render-chapter-parity.test.js';
import { run_tests as runMarginBookParity } from './margin-book-parity.test.js';
import { run_tests as runMarginBookConsumption } from './margin-book-consumption.test.js';
import { run as runSeparatePagesParity } from './separate-pages-parity.test.js';
import { run as runCoverOffFront } from './cover-off-front.test.js';
import { run as runPageModes } from './page-modes.test.js';
import { run as runThemeVariantMultipage } from './theme-variant-multipage.test.js';
import { run as runThemeConsumption } from './theme-consumption.test.js';
import { run as runLiveBookParity } from './live-book-parity.test.js';
import { run as runBookNavConfig } from './book-nav-config.test.js';
import { run as runMasterBookLive } from './master-book-live.test.js';
import { run as runMasterWebsiteLive } from './master-website-live.test.js';
import { run as runSingleFileDoc } from './single-file-doc.test.js';
import { run as runAlwaysRenderRecovery } from './always-render-recovery.test.js';
import { run as runCodeBlockFenceParity } from './code-block-fence-parity.test.js';
import { run as runFencedCode } from './fenced-code.test.js';
import { run as runSaveSingleFile } from './save-single-file.test.js';
import { run as runLiveEditLoop } from './live-edit-loop.test.js';
import { run as runLiveEditSmoke } from './live-edit-smoke.test.js';
import { run as runLiveBookShell } from './live-book-shell.test.js';
import { run as runLiveArticleShell } from './live-article-shell.test.js';
import { run as runConfigToc } from './config-toc.test.js';
import { run as runHeadingAddresses } from './heading-addresses.test.js';
import { run as runHeadingAddressKept } from './heading-address-kept.test.js';
import { run as runRawTextNames } from './raw-text-names.test.js';
import { run as runConfigNumbering } from './config-numbering.test.js';
import { run as runNumberingRule } from './numbering-rule.test.js';
import { run as runFigureChapterNumber } from './figure-chapter-number.test.js';
import { run as runScopedCellNumbering } from './scoped-cell-numbering.test.js';
import { run as runBareBooleans } from './bare-booleans.test.js';
import { run as runVoidElements } from './void-elements.test.js';
import { run as runTableCellPipe } from './table-cell-pipe.test.js';
import { run as runTableHeaderCells } from './table-header-cells.test.js';
import { run as runTableAlignment } from './table-alignment.test.js';
import { run as runFormatNeutrality } from './format-neutrality.test.js';
import { run as runShellAssets } from './shell-assets.test.js';
import { run as runContentPlaces } from './content-places.test.js';
import { run as runSourceConstructs } from './source-constructs.test.js';
import { run as runCodeBoxColours } from './code-box-colours.test.js';
import { run as runMarkdownForms } from './markdown-forms.test.js';
import { run as runMarkdownTips } from './markdown-tips.test.js';
import { run as runEmitShell } from './emit-shell.test.js';
import { runForTest as runPredicateHarness } from './coverage/predicate-harness.mjs';
import { run as runSpecDataDrift } from './coverage/spec-data.test.js';
import { run as runCoverageFresh } from './coverage/coverage-fresh.test.js';
import { run as runHarnessFails } from './coverage/harness-fails.test.js';
import { run as runRegistriesGuard } from './registries-guard.test.js';
import { run as runWalkBudget } from './walk-budget.test.js';
import { run as runStrictMode } from './strict-mode.test.js';
import { run as runCaretFootnoteSigil } from './caret-footnote-sigil.test.js';
import { run as runNoteFreeSpace } from './note-free-space.test.js';
import { run as runGlossaryXref } from './glossary-xref.test.js';
import { run as runRoutingInvariant } from './routing-invariant.test.js';
import { run as runBrowserLiveSwap } from './browser-live-swap.test.js';
import { run as runHoverPreview } from './hover-preview.test.js';
import { run as runPageFiles } from './page-files.test.js';
import { run as runNotesOneRun } from './notes-one-run.test.js';
import { run as runValidityHtml } from './validity-html.test.js';
import { run as runSectionNumberPlacement } from './section-number-placement.test.js';
import { run as runUntitledBookPart } from './untitled-book-part.test.js';
import { run as runConfigNoRegion } from './config-no-region.test.js';
import { run as runXrefName } from './xref-name.test.js';

const suites = [
  ['plugins/doc-type',             runDocType],
  ['plugins/config-discovery',     runConfigDiscovery],
  ['plugins/article-structuring',  runArticleStructuring],
  ['plugins/website-structuring',  runWebsiteStructuring],
  ['routing-invariant',            runRoutingInvariant],
  ['plugins/section-nesting',      runSectionNesting],
  ['untitled-book-part',           runUntitledBookPart],
  ['config-no-region',             runConfigNoRegion],
  ['plugins/heading-levels',       runHeadingLevels],
  ['plugins/content-model',        runContentModel],
  ['list-one-shape',               runListOneShape],
  ['plugins/numbering',            runNumbering],
  ['plugins/xref-resolution',       runXrefResolution],
  ['xref-format-number',            runXrefFormatNumber],
  ['xref-own-words',               runXrefOwnWords],
  ['nested-links',                 runNestedLinks],
  ['handlers/figure',              runFigureHandler],
  ['handlers/math',                runMathHandler],
  ['handlers/xref',                runXrefHandler],
  ['handlers/code-block',          runCodeBlockHandler],
  ['always-render-recovery',       runAlwaysRenderRecovery],
  ['code-block-fence-parity',      runCodeBlockFenceParity],
  ['fenced-code',                  runFencedCode],
  ['handlers/inline-code',         runInlineCodeHandler],
  ['handlers/table',               runTableHandler],
  ['katex-css',                    runKatexCss],
  ['case-transform-guard',         runCaseTransformGuard],
  ['interpret-plugin',             runInterpretPlugin],
  ['map-attributes',               runMapAttributes],
  ['dsl-registry',                 runDslRegistry],
  ['lib/host-accept-sets',         runHostAcceptSets],
  ['math-environments',            runMathEnvironments],
  ['id-prefix',                    runIdPrefix],
  ['html-names',                   runHtmlNames],
  ['lib/shorthand-expansions',     runShorthandExpansions],
  ['lib/registry',                 runRegistry],
  ['lib/walk-normalize',           runWalkNormalize],
  ['lib/ast-helpers',              runAstHelpers],
  ['lib/config-source-edit',       runConfigSourceEdit],
  ['lib/cite-items',               runCiteItems],
  ['cite-prose-typography',        runCiteProseTypography],
  ['cite-mark-after',              runCiteMarkAfter],    // #964: a mark right after a citation curls as after a word
  ['plugins/notes',                runNotes],
  ['plugins/note-placement',        runNotePlacement],
  ['note-homeless-home',           runNoteHomelessHome],
  ['plugins/library-load',         runLibraryLoad],
  ['citation-js-in-part',          runCitationJsInPart],
  ['read-failure',                 runReadFailure],
  ['file-not-found',               runFileNotFound],     // #919: a file that is not there, from the disk as from the web
  ['empty-book',                   runEmptyBook],        // #931: a book with no chapters yet, on every surface
  ['plugins/asset-load',           runAssetLoad],
  ['plugins/src-rebase',            runSrcRebase],
  ['plugins/asset-warnings',       runAssetWarnings],
  ['asset-cells',                  runAssetCells],
  ['data-table-read',              runDataTableRead],    // #860 #861 #862 #517
  ['cell-line',                    runCellLine],         // #990: a parsed cell is the words of one line
  ['data-table-caption',           runDataTableCaption], // #676: a table's caption written first in its body
  ['citation-style-names',         runCitationStyleNames], // #492: a citation style is one citation-js has; the default is apa
  ['citation-numbering',           runCitationNumbering], // #763: the citations formatted together, in the document's order
  ['narrative-numbered',           runNarrativeNumbered], // #863: the narrative form in a numbered style
  ['citation-style-file',          runCitationStyleFile], // #923: a citation style given as a CSL file
  ['exhibit-caption-first',        runExhibitCaptionFirst], // #676: a drawing's, a diagram's and a minipage's caption written first (reply 12)
  ['place-links',                  runPlaceLinks], // a link to a place: <a page#place>, and a place that is not there (reply 16)
  ['minipage-table-cells',         runMinipageTableCells], // a box renames the ids and links in its tables' cells (reply 17, section 3)
  ['csv-field',                    runCsvField], // the one writer of a CSV field, beside its reader
  ['plugins/html-table-skips',     runHtmlTableSkips],   // #865 #869
  ['html-reader-readings',         runHtmlReaderReadings], // how parse5 builds five kinds of HTML, and its fault (reply 9 to session 41)
  ['ehtml-same-tree',              runEhtmlSameTree],      // a document read from HTML is the shorthand's tree (first eHTML slice, test 6)
  ['ehtml-paragraph-block',        runEhtmlParagraphBlock], // a paragraph that holds a block is <emd-p> (reply 14)
  ['html-name-whole',              runHtmlNameWhole],      // html_name_whole, held from the HTML parser (reply 14)
  ['ehtml-book-words',             runEhtmlBookWords],     // <emd-chapter> is <emd-book-part type="chapter"> (first eHTML slice, test 7)
  ['ehtml-pieces',                 runEhtmlPieces],        // every Enscribe tag of tea has its part of the page, in one place (test 5)
  ['ehtml-compartments',           runEhtmlCompartments],  // each tag's compartment, worked out with no browser (reply 5, condition b)
  ['ehtml-loose',                  runEhtmlLoose],         // plain HTML in a loose and a strict document (reply 5, conditions g and h)
  ['ehtml-link-neutral',           runEhtmlLinkNeutral],   // the link changes no page: every stored page, every node linked (test 2)
  ['ehtml-reader-edges',           runEhtmlReaderEdges],   // what the review of the reader found: kept words, plain HTML, sections, the root
  ['messages-name-nodes',          runMessagesNameNodes],  // a step's message names its tree node (ehtml-spelling.md, "Messages")
  ['title-block',                  runTitleBlock],         // #878: read back as a browser reads it, the page's title stands inside its block
  ['ehtml-built-file',             runEhtmlBuiltFile],     // the built file: stored, its compartments written, read back to the author's tree, built again the same
  ['plugins/cite-resolution',      runCiteResolution],
  ['plugins/minipage-cites',       runMinipageCites],
  ['plugins/minipage-config',      runMinipageConfig],
  ['plugins/bibliography',         runBibliography],
  ['handlers/cite',                runCiteHandler],
  ['handlers/diagram-error',       runDiagramError],
  ['diagram-figure',               runDiagramFigure],   // #894: a diagram with a caption stands in a figure
  ['plugins/normalize-to-canonical', runNormalizeToCanonical],
  ['dsl/registry',                 runRegistryDsl],
  ['cdn-versions',                 runCdnVersions],
  ['bundle-load',                  runBundleLoad],
  ['raw-html-comments',            runRawHtmlComments],
  ['same-line-long-form',          runSameLineLongForm],
  ['pipe-shortcut',                runPipeShortcut],         // #799: a ^{…} / _{…} in pipe content is read with the words around it
  ['tag-ends',                     runTagEnds],              // #482: where a tag ends (a slash form with a space or a tab)
  ['math-no-settings',             runMathNoSettings],       // #482: a math sign takes no settings; a bar is a character
  ['code-sign-settings',           runCodeSignSettings],     // a code sign takes settings only right after its back-tick
  ['display-in-a-line',            runDisplayInALine],       // #482: a display sits in a line of text and shows as a block
  ['nested-nav-group',             runNestedNavGroup],
  ['svg-content',                  runSvgContent],
  ['links-images',                 runLinksImages],
  ['addresses',                    runAddresses],
  ['integration',                  runIntegration],
  ['id-scoping',                   runIdScoping],
  ['lib/toc',                      runToc],
  ['lib/theme',                    runTheme],
  ['lib/sidenotes',                runSidenotes],
  ['lib/config-options-doc',       runConfigOptionsDoc],
  ['lib/featured-elements',        runFeaturedElements],
  ['lib/book-regions',             runBookRegions],
  ['article-appendices',           runArticleAppendices],
  ['book-part-type',               runBookPartType],
  ['long-form-atref',              runLongFormAtref],
  ['identifier-at',                runIdentifierAt],
  ['note-margin',                  runNoteMargin],
  ['sidenote-parser-safety',       runSidenoteParserSafety],
  ['library-src',                  runLibrarySrc],
  ['library-bad-entry',            runLibraryBadEntry],
  ['bibliography-cited-works',     runBibliographyCitedWorks],
  ['bibliography-in-place',        runBibliographyInPlace],
  ['strict-mode',                  runStrictMode],
  ['caret-footnote-sigil',         runCaretFootnoteSigil],
  ['note-free-space',              runNoteFreeSpace],
  ['glossary-xref',                runGlossaryXref],
  ['lib/chapter-nav',              runChapterNav],
  ['cover-reading-order',          runCoverReadingOrder],
  ['config-options',               runConfigOptions],
  ['plugins/html-table-cells',     runHtmlTableCells],
  ['smart-typography',             runSmartTypography],
  ['browser-memo',                 runBrowserMemo],
  ['master-document-browser',      runMasterDocumentBrowser],
  ['include',                  runInclude],
  ['include-loops',            runIncludeLoops],
  ['assembly-reads',           runAssemblyReads],
  ['message-file',             runMessageFile],
  ['live-reads',               runLiveReads],
  ['render-parity',                runRenderParity],
  ['cross-page-links',             runCrossPageLinks],
  ['render-chapter-parity',        runRenderChapterParity],
  ['margin-book-parity',           runMarginBookParity],
  ['margin-book-consumption',      runMarginBookConsumption],
  ['separate-pages-parity',        runSeparatePagesParity],
  ['cover-off-front',              runCoverOffFront],
  ['page-modes',                   runPageModes],
  ['theme-variant-multipage',      runThemeVariantMultipage],
  ['theme-consumption',            runThemeConsumption],
  ['live-book-parity',             runLiveBookParity],
  ['book-nav-config',              runBookNavConfig],
  ['master-book-live',             runMasterBookLive],
  ['master-website-live',          runMasterWebsiteLive],
  ['single-file-doc',              runSingleFileDoc],
  ['save-single-file',             runSaveSingleFile],
  ['live-edit-loop',               runLiveEditLoop],
  ['live-edit-smoke',              runLiveEditSmoke],
  ['live-book-shell',              runLiveBookShell],
  ['live-article-shell',           runLiveArticleShell],
  ['config-toc',                   runConfigToc],
  ['heading-addresses',            runHeadingAddresses],
  ['heading-address-kept',         runHeadingAddressKept],
  ['raw-text-names',               runRawTextNames],
  ['config-numbering',             runConfigNumbering],
  ['numbering-rule',               runNumberingRule],
  ['figure-chapter-number',        runFigureChapterNumber],
  ['scoped-cell-numbering',        runScopedCellNumbering],
  ['bare-booleans',                runBareBooleans],
  ['void-elements',                runVoidElements],
  ['table-cell-pipe',              runTableCellPipe],
  ['table-header-cells',           runTableHeaderCells],
  ['table-alignment',              runTableAlignment],
  ['format-neutrality',            runFormatNeutrality],
  ['shell-assets',                 runShellAssets],
  ['content-places',               runContentPlaces],
  ['source-constructs',            runSourceConstructs],
  ['code-box-colours',             runCodeBoxColours],
  ['markdown-forms',               runMarkdownForms],
  ['markdown-tips',                runMarkdownTips],
  ['emit-shell',                   runEmitShell],
  ['coverage/spec-data-drift',     runSpecDataDrift],
  ['coverage/predicate-harness',   runPredicateHarness],
  ['coverage/harness-fails',       runHarnessFails],       // #909: the harness's test fails on a check that fails, unless listed with its issue
  ['coverage/manifest-fresh',      runCoverageFresh],
  ['registries-guard',             runRegistriesGuard],
  ['walk-budget',                  runWalkBudget],
  ['browser-live-swap',            runBrowserLiveSwap],
  ['hover-preview',                runHoverPreview],
  ['page-files',                   runPageFiles],       // a page carries the files its parts need (the stored examples no longer do)
  ['notes-one-run',                runNotesOneRun],   // #816
  ['validity-html',                runValidityHtml],
  ['section-number-placement',     runSectionNumberPlacement],
  ['xref-name',                    runXrefName],
];

let failed = 0;
for (const [name, fn] of suites) {
  console.log(`\n--- ${name} ---`);
  try {
    await fn();
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(err);
  }
}

console.log(`\n${failed === 0 ? 'OK' : 'FAILED'}: ${suites.length - failed}/${suites.length} suites passed`);
if (failed > 0) process.exit(1);

