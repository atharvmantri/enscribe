// The guard of the disposition tables (#491; notes/specs/interchange.md, "The guard").
//
// Every row of every table whose converter exists is run, on the command line's own path: the
// row's example, in its frame, through `enscribe export-jats` or `enscribe import-jats --emd`,
// and, for an export row, back through `import-jats --emd` and `render` on both sides. The guard
// holds the result to the row, check by check, and fails naming each row that does not hold:
//
//   from        the example holds the construct `from` names: for an export row, in the
//               canonical tree the example reads as, or, for an element the pipeline makes
//               (article-title, note-list), in the eHTML the example renders to; for an import
//               row, in the example's XML;
//   converter   the command runs, or refuses the input, and refuses only a `none` row;
//   valid       an export output is valid against the format's DTD (xmllint, as the export tests
//               validate): a format allows a valid file for every row, `none` rows included;
//   to          `to` is in the output more often than in the bare frame's output (or is in it
//               at all, for a construct the bare frame itself holds, or a row whose frame is
//               only its example: an empty document still exports a title); `to: text` keeps the
//               construct's words and wraps no element round exactly them; a `none` row's words
//               are not in the output (an output that is not XML holds nothing);
//   round trip  export rows: `round-trip: maps` needs the two documents to render byte for byte
//               the same (and an attribute of `from` that does not come back is named in the
//               row's note, where the round trip is not a registered failure); a `degrades` round trip that gives back the row's own element must
//               render differently; a `none` round trip gives the words back nowhere;
//   back        `back` is in what comes back, by the same counting as `to`;
//   to, back    and the word rule holds for each: one of the construct's own words stands inside
//               the target, and the lowest element holding its words is the target or a child of
//               it (pairs the rule cannot hold are on WORD_RULE_LIST, held by counting alone);
//   choice      on a row that names a choice, the default's `writes` is in the output, by the same
//               counting as `to`, and no other option's is (more often than in the bare frame's).
//
//   report      for a table whose converter prints from it (the table of Pandoc's tree): a node
//               that takes only `maps` rows reports nothing, a `degrades` / `none` row's message
//               is reported as its `report` says (once per node, or once in the run), and nothing
//               is reported that is not a row's message.
//
// A ROW OF PANDOC'S TREE (pandoc.yaml, #187 slice 3) is run from the tree Pandoc made of its framed
// example (interchange-pandoc-trees.json, made by make-pandoc-trees.mjs), which takes the place of
// the call to Pandoc: through the importer and writeImported, the one function that writes an
// imported tree as source, as `import --emd` does. So these rows run with no Pandoc.
//
// Beside the rows: the importer's own lists of what it handles and drops are held to the import
// rows (each name has a row, or is on NAMES_WITHOUT_ROW with its reason). Every kind of node found
// in a stored Pandoc tree has a row of the table of Pandoc's tree, or is Pandoc's text (TEXT_KINDS).
// The stored trees of that table's rows are held to their framed examples, and, where this machine
// has the Pandoc that made them, to a fresh run. Every stored tree, the read-back corpus's and the
// rows', was made by one Pandoc.
//
// What running does not check (the spec says so): the JATS converters' `message` and `report`,
// which they do not print from the table yet (#496, #513).
//
// A (row, check) that does not hold and is listed in interchange-rows.known-failures.js is a known
// failure, held to the rules of round-trip-law.js: the list only shrinks.

import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SaxesParser } from 'saxes';
import { VOCABULARY } from '@enscribejs/ehtml';
import { INTERCHANGE, meetsSelector, excludeEachOther, isMainRow, rowDecides, loadRows, ENSCRIBE_SIDE, labelRules } from '@enscribejs/ehtml/interchange';
import { DEFAULT_PREFIXES } from '@enscribejs/enscribe/core/xref-prefixes';
// meetsSelector: the one statement of what each form of a selector tests; the importer tests with it too.
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { VFile } from 'vfile';
import { run, writeImported } from '../src/cli.js';
import { convertPandoc, pandocView, pandocNodes, pandocVersion, PANDOC_KINDS, loadPandocRows, loadPandocTables, PANDOC_CASES, IMPORTER_CASES, casesFor, PANDOC_SIDE, fieldsLine, sayingOf, BLOCK_KINDS, PANDOC_API_VERSION, PANDOC_WRITERS, tableFor, holdsLatexPieces } from '../src/pandoc-import.js';
import { enscribeView, GATE_GAPS, exportPandocTree, EXPORT_ROWS, EXPORT_CASES, EXPORT_TABLES, loadExportTables } from '../src/pandoc-export.js';
import { readRowTrees, rowTreeJobs, readerOfFrame, framedPandocExample, makeTextTree, textSha256, readerSha256, mediaFilterSha256, leftOutFilterSha256, piecesSha256, macrosSha256, textUses, restatedTextSha256, probeName, storedTrees, TREE_SUFFIX, PROBE_PNG, writeRowProbeFiles, pandocTables, rowTreeKey, ROW_TREES_PATH, WRITTEN_TABLES, framedRowExample, exportTripJobs, exportTripKey, exportedTree, exportTreeSha256, makeExportTrip, piecesTripJobs, makePiecesTrip } from './make-pandoc-trees.mjs';
import { THREW, judgeRegistry } from './round-trip-law.js';
import { validateFile } from './xmllint.js';
import { HANDLED_META, HANDLED_BACK, DROPPED_METADATA } from '../src/jats-import/index.js';
import { CHECKS, CLASSES, KNOWN_FAILURES } from './interchange-rows.known-failures.js';

// THE PAIRS THE WORD RULE CANNOT HOLD (notes/specs/interchange.md, "The guard"): each (row, check),
// with the reason, held by counting alone. The list only shrinks: a listed pair the rule holds
// fails, and so does a listed pair the guard no longer meets.
const WORD_RULE_REASONS = {
  W1: 'the construct has no words of its own (a link, a citation, a cross-reference, a figure with no caption, the place of a generated list)',
  W2: 'its words reach the output only further than one element inside its target (a figure\'s caption, or its alt text inside its picture; a book part\'s title group, the article\'s metadata, a note in a note group)',
  W3: 'its target\'s words are generated (the title "Untitled"; the number of a cross-reference)',
  W4: 'the Enscribe tree keeps a section flat, so the body of the section the shape becomes is not inside it',
  W5: 'its words are markup the output carries encoded (an SVG drawing, written as a data URI, or as a file of its own)',
  W6: 'its target is where a list is placed; the entries\' words are in another element (the library of a bibliography)',
  W7: 'its words are written in a file of their own beside the output (a library\'s entries, in the BibTeX file the metadata names)',
  W8: 'its target is markup of the format\'s own written raw round its content or before it (the opening and closing lines of amsthm\'s theorems; LaTeX\'s `\\appendix` before an appendix\'s heading): its words stand beside it',
  W9: 'its words are what its row says is not kept, and the run names them (the options a list\'s mark carries, `title={Works cited}`)',
};
const WORD_RULE_LIST = {
  'jats export a-bare': { to: 'W1', back: 'W1' },
  'jats export endnotes': { to: 'W1' },
  'jats export cite': { to: 'W1', back: 'W1' },
  'jats export cite-legacy': { to: 'W1', back: 'W1' },
  'jats export cite-two-keys': { to: 'W1', back: 'W1' },
  'jats export cite-locator': { to: 'W1', back: 'W1' },
  'jats export cite-prefix': { to: 'W1', back: 'W1' },
  'jats export cite-narrative': { to: 'W1', back: 'W1' },
  'jats export cite-suppress-author': { to: 'W1', back: 'W1' },
  'jats export cite-unknown': { to: 'W1' },
  'jats export bibliography': { to: 'W1', back: 'W1' },
  'jats export bibliography-full': { to: 'W1', back: 'W1' },
  'jats export xref': { to: 'W1', back: 'W1' },
  'jats export xref-section': { to: 'W1', back: 'W1' },
  'jats export xref-table': { to: 'W1', back: 'W1' },
  'jats export xref-table-other-prefix': { to: 'W1' },
  'jats export xref-remark': { to: 'W1' },
  'jats export xref-box': { to: 'W1' },
  'jats export xref-code': { to: 'W1', back: 'W1' },
  'jats export xref-note': { to: 'W1', back: 'W1' },
  'jats export xref-unresolved': { to: 'W1' },
  'jats export xref-format-number': { to: 'W1', back: 'W1' },
  'jats export fig-no-caption': { to: 'W1', back: 'W1' },
  'jats export hr': { to: 'W1', back: 'W1' },
  'jats export hr-type': { to: 'W1', back: 'W1' },
  'jats export hr-md': { to: 'W1', back: 'W1' },
  'jats import xref-bibr': { to: 'W1' },
  'quarto import xref': { to: 'W1' },
  'quarto import xref-and-cite': { to: 'W1' },
  'quarto import quarto-image-alone': { to: 'W1' },
  'quarto import figure-bare': { to: 'W1' },
  'quarto import document': { to: 'W1' },
  'quarto import meta-number-sections': { to: 'W1' },
  'quarto import meta-toc': { to: 'W1' },
  // R Markdown (#187): bookdown's reference prints a number; the output format's name is what its row says is not
  // imported, and the run names it.
  'rmarkdown import bookdown-ref': { to: 'W3' },
  'rmarkdown import bookdown-ref-to-code': { to: 'W3' },
  'rmarkdown import bookdown-ref-equation': { to: 'W3' },
  'rmarkdown import output-number-sections': { to: 'W9' },
  'latex import latex-document': { to: 'W1' },
  'latex import latex-eqref': { to: 'W1' },
  'latex import latex-appendix': { to: 'W1' },
  'latex import latex-maketitle': { to: 'W1' },
  'latex import latex-tableofcontents': { to: 'W1' },
  'latex import latex-secnumdepth-off': { to: 'W1' },
  'latex import latex-secnumdepth-on': { to: 'W1' },
  'latex import latex-pandocbounded': { to: 'W1' },
  'latex import latex-printbibliography': { to: 'W1' },
  'latex import latex-printbibliography-moved': { to: 'W1' },
  'latex import latex-figure-uncaptioned': { to: 'W1' },
  'latex import latex-printbibliography-options': { to: 'W9' },
  'latex import latex-bibliography': { to: 'W1' },
  'latex import latex-bibliography-moved': { to: 'W1' },
  'jats import xref-fn': { to: 'W1' },
  'jats export meta': { to: 'W2' },
  'jats export article-tag-form': { to: 'W2' },
  'jats export article-back': { to: 'W2' },
  'jats export book-part': { to: 'W2' },
  'jats export book-part-part': { to: 'W2' },
  'jats export book-part-appendix': { to: 'W2' },
  'jats export book-part-preface': { to: 'W2' },
  'jats export book-part-foreword': { to: 'W2' },
  'jats export book-part-dedication': { to: 'W2' },
  'jats export note-list': { to: 'W2' },
  'jats export fig': { to: 'W2' },
  'jats export figure': { to: 'W2' },
  'jats export fig-alt': { to: 'W2' },
  'jats export fig-unnumbered': { to: 'W2' },
  'jats export fig-width': { to: 'W2' },
  'jats export fig-align': { to: 'W2' },
  'jats export article-untitled': { to: 'W3' },
  'latex import latex-ref': { to: 'W3' },
  'latex import latex-autoref': { to: 'W3' },
  'latex import latex-ref-list': { to: 'W3' },
  'latex import latex-autoref-capital': { to: 'W3' },
  'jats import xref-bibr-two': { to: 'W3' },
  'jats import xref-fig': { to: 'W3' },
  'jats import xref-table': { to: 'W3' },
  'jats import xref-sec': { to: 'W3' },
  'jats import xref-disp-formula': { to: 'W3' },
  'jats import xref-statement': { to: 'W3' },
  'jats import author-notes': { to: 'W4' },
  'jats import funding-group': { to: 'W4' },
  'jats import funding-award': { to: 'W4' },
  'jats import sec-untitled': { to: 'W4' },
  'jats export svg': { to: 'W5' },
  'jats export svg-unnumbered': { to: 'W5', back: 'W5' },
  'jats export bibliography-auto': { back: 'W6' },
  'jats import ref-list': { to: 'W6' },
  'jats import ref-list-uncited': { to: 'W6' },
  // The table of Pandoc's tree (#187 slice 3; its export rows, #536).
  'pandoc export xref': { to: 'W1', back: 'W1' },
  'pandoc export xref-type': { to: 'W1', back: 'W1' },
  'pandoc export xref-unlinked': { to: 'W1' },
  'pandoc export article-numbering': { to: 'W2' },
  'pandoc export article-note-position': { to: 'W2' },
  'pandoc export hr': { to: 'W1', back: 'W1' },
  'pandoc export hr-type': { to: 'W1', back: 'W1' },
  'pandoc export br': { to: 'W1' },
  'pandoc export xref-unresolved': { to: 'W1', back: 'W1' },
  'pandoc export article-back': { to: 'W2' },
  'pandoc export glossary': { to: 'W2' },
  // A figure's caption is also its picture's alt text, inside the picture (#536, step 2a).
  'pandoc export fig': { to: 'W2' },
  'pandoc export figure': { to: 'W2' },
  'pandoc export fig-unnumbered': { to: 'W2' },
  'pandoc export fig-align': { to: 'W2' },
  'pandoc export fig-type': { to: 'W2' },
  'pandoc export fig-border': { to: 'W2' },
  'pandoc export fig-uncaptioned': { to: 'W1', back: 'W1' },
  // A drawing is a picture written as an SVG file: its words are markup the output carries encoded.
  'pandoc export svg': { to: 'W5' },
  'pandoc export svg-unnumbered': { to: 'W5' },
  'pandoc export svg-border': { to: 'W5' },
  'pandoc export svg-bare': { to: 'W5', back: 'W5' },
  'pandoc export svg-uncaptioned': { to: 'W5', back: 'W5' },
  // A citation, a list of references and a library (#536, step 2a).
  'pandoc export cite': { to: 'W1', back: 'W1' },
  'pandoc export cite-narrative': { to: 'W1', back: 'W1' },
  'pandoc export cite-suppress-author': { to: 'W1', back: 'W1' },
  'pandoc export bibliography': { to: 'W1', back: 'W1' },
  'pandoc export bibliography-full': { to: 'W1', back: 'W1' },
  'pandoc export data': { to: 'W7', back: 'W7' },
  'pandoc export library': { to: 'W7', back: 'W7' },
  'pandoc export library-converted': { to: 'W7', back: 'W7' },
  'latex export bibliography': { to: 'W1', back: 'W1' },
  'latex export bibliography-full': { to: 'W1', back: 'W1' },
  'latex export bibliography-id': { to: 'W1', back: 'W1' },
  'latex export bibliography-auto': { back: 'W6' },
  'latex export glossary': { to: 'W2' },
  // LaTeX's own rows for an SVG picture (#536, step 2b): as Pandoc's drawing and figure rows.
  'latex export svg': { to: 'W5' },
  'latex export svg-bare': { to: 'W5', back: 'W5' },
  'latex export fig-svg': { to: 'W2' },
  'latex export cite': { to: 'W1', back: 'W1' },
  // Quarto's own forms (#536, reply 28-12): a reference and a list have no words of their own.
  'quarto export xref-statement': { to: 'W1', back: 'W1' },
  'quarto export xref-unresolved-quarto': { to: 'W1', back: 'W1' },
  'quarto export bibliography': { to: 'W1', back: 'W1' },
  'quarto export bibliography-full': { to: 'W1', back: 'W1' },
  // Quarto's numbers (#536, reply 28-13): its figure, drawing and reference rows, as Pandoc's; LaTeX's list
  // before an appendix, as its list.
  'quarto export xref-numbered': { to: 'W1', back: 'W1' },
  'quarto export fig-unlabelled': { to: 'W2' },
  'quarto export fig-unnumbered': { to: 'W2' },
  'quarto export fig-uncaptioned': { to: 'W1', back: 'W1' },
  'quarto export svg-unlabelled': { to: 'W5' },
  'quarto export svg-unnumbered': { to: 'W5' },
  'quarto export svg-uncaptioned': { to: 'W5', back: 'W5' },
  'latex export bibliography-before-appendix': { to: 'W1', back: 'W1' },
  // A book (#536, part 3): LaTeX's matter commands, written raw before what they open; and
  // Quarto's lettered appendix, as Pandoc's.
  'latex export book-front': { to: 'W8' },
  'latex export book-body': { to: 'W8' },
  'latex export book-back': { to: 'W8' },
  'quarto export book-part-appendix-lettered': { to: 'W8' },
  // An article's appendix (#536, step 2c): LaTeX's \\appendix, then its heading.
  'pandoc export book-part-appendix': { to: 'W8' },
  // LaTeX's references (#536, step 2b): the words the render prints, round `\\ref` or linked.
  'latex export xref': { to: 'W1', back: 'W1' },
  'latex export xref-words': { to: 'W1', back: 'W1' },
  'latex export xref-type': { to: 'W1', back: 'W1' },
  'latex export xref-unlinked': { to: 'W1', back: 'W1' },
  // LaTeX's theorems and proofs (#536, step 2b): amsthm's environments round their content.
  'latex export theorem': { to: 'W8' },
  'latex export lemma': { to: 'W8' },
  'latex export corollary': { to: 'W8' },
  'latex export proposition': { to: 'W8' },
  'latex export definition': { to: 'W8' },
  'latex export example': { to: 'W8' },
  'latex export remark': { to: 'W8' },
  'latex export theorem-name': { to: 'W8' },
  'latex export lemma-name': { to: 'W8' },
  'latex export corollary-name': { to: 'W8' },
  'latex export proposition-name': { to: 'W8' },
  'latex export definition-name': { to: 'W8' },
  'latex export example-name': { to: 'W8' },
  'latex export remark-name': { to: 'W8' },
  'latex export proof': { to: 'W8' },
  'latex export proof-name': { to: 'W8' },
  'latex export proof-numbered': { to: 'W8' },
  'pandoc export cite-narrative-group': { to: 'W1', back: 'W1' },
  // Code a dataset holds: the construct's words are the dataset's.
  'pandoc export code-src': { to: 'W1', back: 'W1' },
  'pandoc export code-block-src': { to: 'W1', back: 'W1' },
  'pandoc export diagram-src': { to: 'W1', back: 'W1' },
  'pandoc import horizontal-rule': { to: 'W1' },
  'pandoc import div-refs': { to: 'W1' },
  'pandoc import meta-nocite-all': { to: 'W1' },
  'pandoc import div-refs-moved': { to: 'W1' },
  'pandoc import div-refs-own-heading': { to: 'W1' },
  'pandoc import div-refs-attributes': { to: 'W1' },
  'pandoc import image-alone': { to: 'W1' },
};
/** The reasons of the list that say a construct's words are written somewhere other than its target. */
const WORDS_ELSEWHERE = new Set(['W5', 'W6', 'W7']);
const WORD_RULE_SEEN = new Set();
const WORD_RULE_HELD = new Set();
const WORD_LIST_PROBLEMS = [];
const NOTE_PROBLEMS = []; // rows whose `from` tests an attribute that does not come back, and whose note does not say so
const WORD_RULE_FAILING = new Set(); // failing the rule: so every one is a registered failure, or the run fails
const CHOICES_HELD = new Set(); // "format choice" pairs that reached the choice check on some row
let countingPairs = true; // false while the false rows run: they are not rows of the table

// THE ATTRIBUTES THE EXPORT ROWS READ (#536; notes/specs/interchange.md, "The guard"): every attribute
// the vocabulary declares for an element is tested by an export row of the table of Pandoc's tree (its
// `from`), read by one (a presence test of its `to`), or named here with the reason it is neither. So an
// attribute no row says anything about fails, and nothing an author writes is left out of the rows in
// silence. The list only shrinks: a name a row now covers, or one the vocabulary no longer declares, fails.
const ATTRIBUTE_REASONS = {
  A1: 'read by the exporter itself: what the element is built from (a link\'s address, a code\'s language, a figure\'s picture, a table\'s rows, an opaque frame\'s caption, a citation\'s items, a library\'s text), or the document\'s class',
  A2: 'a child element: lifted by the gate, or read as the child of its name where the content of tags is read (an attribute that is content, #515), which takes rows of its own',
  A3: 'named in the message of its element\'s main row',
  A4: 'its element is left out whole, by a `none` row that reports it',
  A5: 'on an element the pipeline makes, which no canonical tree holds',
  A6: 'its element is built by part 2 of pandoc-export (#536); until then the export stops on it',
  A7: 'no effect on the page (reserved), or a behaviour of the page that no file the export writes has',
  A8: 'decided by the render\'s own run, which a case reads (whether it numbered the node)',
};
const ATTRIBUTES_WITHOUT_ROW = {
  'a.href': 'A1', 'fig.src': 'A1', 'fig.alt': 'A1', 'fig.width': 'A1', 'code.language': 'A1', 'code-block.language': 'A1', 'inline-code.language': 'A1',
  'svg.width': 'A1', 'svg.height': 'A1', 'svg.viewBox': 'A1', 'svg.caption': 'A1', 'svg.title': 'A1', 'diagram.title': 'A1',
  'table.format': 'A1', 'table.headers': 'A1', 'table.parse-text': 'A1', 'table.parse-columns': 'A1', 'table.src': 'A1', 'table.caption': 'A1', 'table.title': 'A1',
  'cite.keys': 'A1', 'cite.page': 'A1', 'cite.chapter': 'A1', 'cite.section': 'A1', 'cite.prefix': 'A1', 'cite.suffix': 'A1', 'library.format': 'A1', 'library.src': 'A1', 'diagram.engine': 'A1', 'xref.format': 'A1', 'meta.type': 'A1',
  'aside.title': 'A2', 'aside.caption': 'A2', 'fig.caption': 'A2', 'fig.title': 'A2', 'meta.title': 'A2', 'meta.subtitle': 'A2', 'frame.title': 'A2', 'frame.caption': 'A2', 'minipage.title': 'A2', 'minipage.caption': 'A2', 'author.name': 'A2', 'author.affiliation': 'A2', 'author.orcid': 'A2', 'author.email': 'A2',
  'abbr.title': 'A3', 'lost.what': 'A3', 'lost.line': 'A3', 'aside.numbered': 'A3', 'aside.border': 'A3', 'frame.numbered': 'A3', 'frame.border': 'A3', 'theorem.numbered': 'A3', 'lemma.numbered': 'A3', 'corollary.numbered': 'A3', 'proposition.numbered': 'A3', 'definition.numbered': 'A3', 'example.numbered': 'A3', 'remark.numbered': 'A3', 'proof.numbered': 'A3', 'details.open': 'A3', 'diagram.caption': 'A3',
  'config.notes': 'A4', 'editor.name': 'A4', 'editor.affiliation': 'A4', 'editor.orcid': 'A4', 'editor.email': 'A4', 'editor.role': 'A4', 'item.src': 'A4', 'nav-group.title': 'A4', 'license.href': 'A4', 'dataset.format': 'A4', 'dataset.src': 'A4',
  'bib-entry.type': 'A5', 'note-list.type': 'A5',
  'book.numbering-style': 'A6', 'book.note-position': 'A6', 'meta.book-part-type': 'A6', 'minipage.numbered': 'A6', 'minipage.border': 'A6', 
  'xref.preview': 'A7', 'xref.title': 'A7', 'table.type': 'A7', 'bibliography.style': 'A7', 'bibliography.sort': 'A7',
  'list.reversed': 'A7',
  'display-math.numbered': 'A8', 'fig.numbered': 'A8', 'svg.numbered': 'A8', 'table.numbered': 'A8',
};

/** The attribute check over the export rows of the table of Pandoc's tree: what fails, as messages. */
function checkExportAttributes(table) {
  const problems = [];
  const key = (n) => Object.keys(VOCABULARY).find((k) => VOCABULARY[k] === VOCABULARY[n]) ?? n;
  const declared = new Set();
  const seen = new Set();
  for (const [name, entry] of Object.entries(VOCABULARY)) {
    if (seen.has(entry)) continue;
    seen.add(entry);
    const a = entry.enscribe_attributes ?? {};
    const rows = (table.export ?? []).filter((r) => key(r.selectors.from.name) === name);
    // A `to` test reads the node's attribute of its name only where it is a presence test (`[target]`);
    // a value test sets a field of the output (`RawBlock[format=html]`), whatever the node holds.
    const covered = new Set([...rows.flatMap((r) => r.selectors.from.attrs.map((x) => x.name)), ...rows.flatMap((r) => r.selectors.to?.attrs?.filter((x) => x.op === 'present').map((x) => x.name) ?? [])]);
    for (const attr of new Set([...Object.keys(a.kwargs ?? {}), ...Object.keys(a.booleans ?? {}), ...(a.positional ?? []).map((p) => p.name)])) {
      if (attr === 'id') continue;
      const pair = `${name}.${attr}`;
      declared.add(pair);
      const listed = ATTRIBUTES_WITHOUT_ROW[pair];
      if (covered.has(attr) && listed) problems.push(`${pair} is read by an export row now: delete it from the list of attributes without one`);
      if (!covered.has(attr) && !listed) problems.push(`${pair}: no export row tests or reads it, and it is not on the list of attributes without one`);
    }
  }
  for (const [pair, reason] of Object.entries(ATTRIBUTES_WITHOUT_ROW)) {
    if (!declared.has(pair)) problems.push(`${pair}: the vocabulary declares no such attribute: delete it from the list`);
    if (!ATTRIBUTE_REASONS[reason]) problems.push(`${pair}: the reason ${reason} is not one of the list's`);
  }
  return problems;
}

// THE IMPORTER'S OWN LISTS, HELD TO THE IMPORT ROWS (notes/specs/interchange.md, "The guard"): each
// name a list of the importer gives is the element of an import row's `from`, or stands here with
// its reason. N2 names the row whose example holds the element, and the guard checks that it does.
// The list only shrinks: a name here that has a row of its own, or that no list of the importer
// gives any more, fails. It goes with the importer's lists (#513).
const NAMES_WITHOUT_ROW_REASONS = {
  N1: 'a wrapper: the importer reads its children, which have rows',
  N2: 'held in the example of another row, which it goes with',
  N3: 'no row yet: publishing metadata, or a part of the back matter, that no probe has shown on its own',
};
const NAMES_WITHOUT_ROW = {
  jats: {
    'contrib-group': { reason: 'N1' }, 'fn-group': { reason: 'N1' }, 'app-group': { reason: 'N1' },
    issue: { reason: 'N2', row: 'volume' }, fpage: { reason: 'N2', row: 'volume' }, lpage: { reason: 'N2', row: 'volume' },
    license: { reason: 'N2', row: 'permissions' },
    date: { reason: 'N3' }, title: { reason: 'N3' }, label: { reason: 'N3' }, 'volume-id': { reason: 'N3' },
    'volume-series': { reason: 'N3' }, 'issue-id': { reason: 'N3' }, 'issue-title': { reason: 'N3' }, 'issue-part': { reason: 'N3' },
    'page-range': { reason: 'N3' }, product: { reason: 'N3' }, 'pub-history': { reason: 'N3' }, 'related-object': { reason: 'N3' },
    'author-comment': { reason: 'N3' }, 'aff-alternatives': { reason: 'N3' }, x: { reason: 'N3' },
  },
};

/** The importer's lists against the import rows: what fails, as messages. */
function checkImporterLists(format, table, lists) {
  const problems = [];
  const rows = table.import ?? [];
  const rowNames = new Set(rows.map((r) => r.selectors.from?.name));
  const named = new Map();
  for (const [list, names] of Object.entries(lists)) for (const n of names) named.set(n, [...(named.get(n) ?? []), list]);
  const without = NAMES_WITHOUT_ROW[format] ?? {};
  for (const [n, where] of named) {
    if (!rowNames.has(n) && !without[n]) problems.push(`${n} (in ${where.join(', ')}) has no import row and is not on the list of names without one`);
  }
  for (const [n, { reason, row }] of Object.entries(without)) {
    if (!NAMES_WITHOUT_ROW_REASONS[reason]) problems.push(`${n}: the reason ${reason} is not one of the list's`);
    if (rowNames.has(n)) problems.push(`${n} has an import row of its own now: delete it from the list of names without one`);
    if (!named.has(n)) problems.push(`${n} is in no list of the importer any more: delete it from the list of names without one`);
    if (reason === 'N2') {
      const r = rows.find((x) => x.id === row);
      if (!r || xmlElements(parseXml(`<w>${r.example}</w>`), { name: n, classes: [], attrs: [] }).length === 0) problems.push(`${n}: the row ${row} is gone, or its example holds no <${n}>`);
    }
  }
  return problems;
}

// The converter of each format, by the commands that run it. A table with no converter here
// fails: its rows would be rows nothing runs.
const CONVERTERS = {
  jats: {
    exportCommand: 'export-jats', importCommand: 'import-jats', extension: 'xml', validate: validateFile,
    // The importer's own lists of the shapes it handles and drops (#491, Q9), until it reads the table (#513).
    importerLists: { HANDLED_META, HANDLED_BACK, DROPPED_METADATA },
    checkRow: (table, conv, row, dir, bare, direction) => (direction === 'export' ? checkExportRow : checkImportRow)(table, conv, row, dir, bare),
    printsFromTable: false,
  },
  // The table of Pandoc's tree: import only, each row run from its stored tree (no Pandoc). The
  // importer prints from the table, so the `report` check is run on its rows. A table that extends it
  // (the Quarto table) is run by the same converter, the importer reading by that table.
  pandoc: {
    checkRow: (table, conv, row, dir, bare, direction) => (direction === 'export' ? checkPandocExportRow : checkPandocRow)(table, row, dir, bare),
    bare: (table, row, dir, direction) => (direction === 'export' ? pandocExportRun : pandocRun)(table, row, '', dir),
    printsFromTable: true,
  },
};

// The checks, in the order they run (CHECKS, from the registry's module); every row reports each.

// What a selector sees of a canonical node (enscribeView), and the temporary list of Markdown nodes
// the gate does not yet make into their element (GATE_GAPS): stated once, by the exporter.

// THE GUARD'S PROMISE, TESTED: rows changed to something false must fail, each naming the row,
// in the check given. F1-F5 are the first review's (2026-12-11), one per check; S1-S4 are the
// false rows that review found the guard let pass, which the rulings on Q6 and Q7 close.
const sel = (name, attrs = []) => ({ name, classes: [], attrs });
const withRow = (fields, selectors = {}) => (table, row) => [table, { ...row, ...fields, selectors: { ...row.selectors, ...selectors } }];
const FALSE_ROWS = [
  { label: 'F1', format: 'jats', direction: 'export', id: 'i-type', check: 'from', what: '`from` names a type the example does not have',
    change: withRow({ from: 'i[type=foreign]' }, { from: sel('i', [{ name: 'type', op: '=', value: 'foreign' }]) }) },
  { label: 'F2', format: 'jats', direction: 'export', id: 'item', check: 'converter', what: 'a refused website element said to degrade',
    change: withRow({ disposition: 'degrades', to: 'text', message: 'x', 'round-trip': 'degrades', back: 'text' }) },
  { label: 'F3', format: 'jats', direction: 'export', id: 'sub', check: 'to', what: '`to: sup` for a subscript', change: withRow({ to: 'sup' }, { to: sel('sup') }) },
  // JATS has one `<bold>` for `<strong>` and `<b>`: `<b>` comes back, and renders differently.
  { label: 'F4', format: 'jats', direction: 'export', id: 'strong', check: 'round trip', what: 'a false `round-trip: maps`', change: withRow({ 'round-trip': 'maps' }) },
  { label: 'F5', format: 'jats', direction: 'export', id: 'em', check: 'back', what: '`back: em`, where `<i>` comes back', change: withRow({ back: 'em' }, { back: sel('em') }) },
  // A construct the export loses, between two paragraphs: only the word rule sees the claim is false. (Until #480 it
  // was the fence, which the export lost; a fence is the code block now, and the Markdown quotation is still lost.)
  { label: 'S1', format: 'jats', direction: 'export', id: 'blockquote-md', check: 'to', what: 'a lost quotation said to degrade to `<p>`, which the paragraphs round it make',
    change: withRow({ example: 'Alpha.\n\n> A short quotation.\n\nBravo.', disposition: 'degrades', to: 'p', back: 'p', 'round-trip': 'degrades' }, { to: sel('p'), back: sel('p') }) },
  { label: 'S2', format: 'jats', direction: 'export', id: 'title', check: 'to', what: '`to: article-meta`, the element round the title', change: withRow({ to: 'article-meta' }, { to: sel('article-meta') }) },
  { label: 'S3', format: 'jats', direction: 'export', id: 'title-inline', check: 'to', what: '`to: article-meta` on a variant whose frame is only its example', change: withRow({ to: 'article-meta' }, { to: sel('article-meta') }) },
  { label: 'S4', format: 'jats', direction: 'export', id: 'note-margin', check: 'choice', what: 'the margin-notes default changed to `fn`',
    change: (table, row) => [{ ...table, choices: { ...table.choices, 'margin-notes': { ...table.choices['margin-notes'], default: 'fn' } } }, row] },
  // The table of Pandoc's tree (#187 slice 3): one false row for each of `from`, `to` and `report`.
  { label: 'P1', format: 'pandoc', direction: 'import', id: 'emph', check: 'to', what: '`to: b` for emphasis', change: withRow({ to: 'b' }, { to: sel('b') }) },
  { label: 'P2', format: 'pandoc', direction: 'import', id: 'header-2', check: 'from', what: '`from` names a level the example does not have',
    change: withRow({ from: 'Header[level=3]' }, { from: sel('Header', [{ name: 'level', op: '=', value: '3' }]) }) },
  { label: 'P3', format: 'pandoc', direction: 'import', id: 'strong', check: 'report', what: 'a mapping said to degrade, with a message nothing prints',
    change: withRow({ disposition: 'degrades', message: 'Strong words are not kept.' }) },
  // A main row whose example meets a row with a case of its kind: `header` run on the example of
  // `header-attributes` (a heading with classes), which only a stored tree can give (treeOf).
  { label: 'P4', format: 'pandoc', direction: 'import', id: 'header', check: 'from', what: 'a main row whose example holds its kind\'s case',
    change: withRow({ treeOf: 'header-attributes' }) },
  // The rows said on the page alone: a construct the example does not hold, and one the reader hands over.
  { label: 'W1', format: 'word', direction: 'import', id: 'word-layout', check: 'from', what: 'a page row whose example does not hold its construct',
    change: withRow({ from: 'w:rPr' }, { from: sel('w:rPr') }) },
  { label: 'W2', format: 'word', direction: 'import', id: 'word-formatting', check: 'report', what: 'a page row about words, which the reader hands over',
    change: withRow({ from: 'w:t' }, { from: sel('w:t') }) },
  // The export rows of Pandoc's tree (#536): each check the exporter's rows are held to, shown a false row.
  { label: 'X1', format: 'pandoc', direction: 'export', id: 'b', check: 'to', what: '`to` names a kind the tree does not hold',
    change: withRow({ to: 'Emph' }, { to: sel('Emph') }) },
  { label: 'X2', format: 'pandoc', direction: 'export', id: 'kbd', check: 'round trip', what: 'a round trip said to map, where what comes back renders otherwise',
    change: withRow({ 'round-trip': 'maps' }) },
  { label: 'X3', format: 'pandoc', direction: 'export', id: 'title-in-box', check: 'from', what: 'a variant whose case no node of its example meets',
    change: withRow({ example: '<subtitle | A Second Line>', frame: 'meta' }) },
  { label: 'X4', format: 'pandoc', direction: 'export', id: 'b', check: 'round trip', what: 'a round trip said to degrade, where the construct comes back whole and the page is the same',
    change: withRow({ 'round-trip': 'degrades' }) },
  // LaTeX's own rows run through the file Pandoc's LaTeX writer makes: LaTeX takes no HTML.
  { label: 'X5', format: 'latex', direction: 'export', id: 'table-html', check: 'to', what: 'a table written in HTML said to degrade to its words in LaTeX',
    change: withRow({ disposition: 'degrades', to: 'text', message: 'x', back: 'text', 'round-trip': 'degrades' }) },
  // A choice that follows a setting: the option for the render's default value is the default.
  { label: 'X6', format: 'latex', direction: 'export', id: 'cite', check: 'choice', what: 'the citation-style default changed to `authoryear`',
    change: (table, row) => [{ ...table, choices: { ...table.choices, 'citation-style': { ...table.choices['citation-style'], default: 'authoryear' } } }, row] },
];

const PNG = PROBE_PNG;

// ─── the command line ─────────────────────────────────────────────────────────

/** Run one command of the CLI in this process; its exit code and what it wrote. */
function cli(argv) {
  let stdout = '';
  let stderr = '';
  const code = run(argv, { stdout: { write: (s) => { stdout += s; } }, stderr: { write: (s) => { stderr += s; } } });
  assert.ok(typeof code === 'number', `${argv.join(' ')}: the command did not finish synchronously`);
  return { code, stdout, stderr };
}

/** The document element of a fragment render, as the jats-dispositions probes cut it. */
function documentPart(html) {
  const m = /\n<(article|book|website|main|div|nav)\b/.exec(html);
  return (m ? html.slice(m.index + 1) : html).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
}

function render(path) {
  const r = cli(['render', path, '--fragment', '--no-embed', '--quiet']);
  return r.code === 0 ? documentPart(r.stdout) : null;
}

// ─── reading a source: its canonical tree, and (when asked) its render ────────

const norm = (s) => s.replace(/\s+/g, ' ').trim();

/** A source file: the canonical tree it reads as, and its eHTML render, made only when asked. */
function source(path) {
  let html;
  return {
    gate: liftToCanonicalMdast(readFileSync(path, 'utf8')),
    html: () => (html === undefined ? (html = render(path) ?? '') : html),
  };
}

/** The words a node holds, whatever its shape. */
function wordsOf(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(wordsOf).join(' ');
  // A comment (`html`) holds its words in its value, as code does.
  if (['text', 'inlineCode', 'code', 'math', 'inlineMath', 'html'].includes(node.type)) return node.value ?? '';
  // What the parser could not read holds its words as typed, in `source`.
  if (node.type === 'enscribeParseError') return node.source ?? '';
  let out = typeof node.content === 'string' ? node.content : '';
  for (const key of ['children', 'content']) if (Array.isArray(node[key])) out += ' ' + node[key].map(wordsOf).join(' ');
  return out;
}


/** Names match, counting an alias as its target (they share one vocabulary entry). */
function sameName(a, b) {
  return a === b || (VOCABULARY[a] !== undefined && VOCABULARY[a] === VOCABULARY[b]);
}


function* walkTree(node) {
  if (!node || typeof node !== 'object') return;
  yield node;
  for (const key of ['children', 'content']) if (Array.isArray(node[key])) for (const c of node[key]) yield* walkTree(c);
}

/**
 * How often a source holds a construct: in its canonical tree; or, for a selector that is only a
 * name and is found nowhere in that tree, as an element of that name in its eHTML render (an
 * element the pipeline makes).
 */
function countIn(src, sel) {
  let n = 0;
  for (const x of walkTree(src.gate)) if (meetsSelector(sel, enscribeView(x))) n++;
  if (n > 0 || sel.classes.length > 0 || sel.attrs.length > 0) return n;
  const names = [sel.name, ...Object.keys(VOCABULARY).filter((k) => k !== sel.name && sameName(k, sel.name))];
  for (const name of names) n += (src.html().match(new RegExp(`<${name}[\\s>/]`, 'g')) ?? []).length;
  return n;
}

/** The node of the canonical tree a selector names, for its words (null where only the render has it). */
function findIn(src, sel) {
  for (const x of walkTree(src.gate)) if (meetsSelector(sel, enscribeView(x))) return x;
  return null;
}

/**
 * The words of the construct a row's `from` meets. An attribute that is content (a caption, a title, a
 * name) is a child of its element once read (notes/specs/recursive-content-spec.md, "Attributes that are
 * content"). Where the row's `from` tests it, it is what the author typed on the construct, and the round
 * trip judges it, as it judges any attribute `from` tests (`typedBack` in checkRoundTrip): its words are
 * left out of the construct's here, as they were when the reading kept it a string.
 */
function constructWords(src, sel) {
  const node = findIn(src, sel);
  const kwargs = node?.type === 'enscribeTag' ? VOCABULARY[node.tagname]?.enscribe_attributes?.kwargs ?? {} : {};
  const tested = new Set((sel.attrs ?? []).map((a) => kwargs[a.name]).filter((d) => d?.role === 'content').map((d) => d.lifts_to_child));
  if (!tested.size) return norm(wordsOf(node));
  const own = (list) => (Array.isArray(list) ? list.filter((c) => !(c?.type === 'enscribeTag' && tested.has(c.tagname))) : list);
  return norm(wordsOf({ ...node, children: own(node.children), content: own(node.content) }));
}

/** No node of the tree holds exactly these words and nothing else: nothing wraps them. */
function wrapsExactly(tree, words, elementsOnly, exceptLink = null) {
  for (const n of walkTree(tree)) {
    if (elementsOnly && !(n.type === 'enscribeTag' || n.name)) continue;
    // The one link passed over: a link to that address (`exceptLink`), whatever form holds it.
    if (exceptLink !== null && (n.type === 'link' || n.tagname === 'a') && (n.url ?? n.kwargs?.href ?? n.positional?.[0]) === exceptLink) continue;
    if (n.name === '#root' || ['text', 'root', 'paragraph'].includes(n.type)) continue;
    if (n.type === 'enscribeTag' && ['p', 'article', 'article-body', 'book', 'book-body'].includes(n.tagname)) continue;
    if (norm(n.text ?? wordsOf(n)) === words) return true;
  }
  return false;
}

// ─── the other format's XML ───────────────────────────────────────────────────

/** Parse XML into { name, attrs, children, text }, or null when it is not XML. */
function parseXml(xml) {
  const root = { name: '#root', attrs: new Map(), children: [], text: '', parent: null, words: new Set(), wordList: [] };
  const stack = [root];
  const parser = new SaxesParser({ xmlns: false });
  let failed = false;
  parser.on('error', () => { failed = true; });
  parser.on('opentag', (t) => {
    const el = { name: t.name, attrs: new Map(Object.entries(t.attributes)), children: [], text: '', parent: stack[stack.length - 1], words: new Set(), wordList: [] };
    stack[stack.length - 1].children.push(el);
    stack.push(el);
  });
  parser.on('closetag', () => { stack.pop(); });
  // Words are taken text node by text node, so two elements' words never run together.
  const addText = (s) => { const ws = wordsIn(s); for (const el of stack) { el.text += s; for (const w of ws) { el.words.add(w); el.wordList.push(w); } } };
  parser.on('text', addText);
  parser.on('cdata', addText);
  try { parser.write(xml).close(); } catch { failed = true; }
  return failed ? null : root;
}
function* walkXml(el) { yield el; for (const c of el.children) yield* walkXml(c); }
const xmlView = (el) => ({ name: el.name, classes: (el.attrs.get('class') ?? '').split(/\s+/).filter(Boolean), attrs: el.attrs });
const xmlElements = (root, sel) => (root ? [...walkXml(root)].filter((el) => el.name !== '#root' && meetsSelector(sel, xmlView(el))) : []);

// ─── the word rule (notes/specs/interchange.md, "The guard"; the ruling on Q7) ─────

const wordsIn = (s) => String(s ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The construct's own words: those every occurrence of which, in the whole, is inside it. */
function ownWords(inside, whole) {
  const count = (list) => list.reduce((m, w) => m.set(w, (m.get(w) ?? 0) + 1), new Map());
  const a = count(inside);
  const b = count(whole);
  return [...a.keys()].filter((w) => a.get(w) === b.get(w));
}

/** The inner HTML of each element of this name in a render, nesting-aware; and a render's words. */
function renderInner(html, name) {
  const out = [];
  const open = new RegExp(`<${name}(?=[\\s>/])[^>]*>`, 'g');
  while (open.exec(html)) {
    const tag = new RegExp(`<(/?)${name}(?=[\\s>/])[^>]*>`, 'g');
    tag.lastIndex = open.lastIndex;
    let level = 1;
    for (let t = tag.exec(html); t; t = tag.exec(html)) {
      level += t[1] ? -1 : 1;
      if (level === 0) { out.push(html.slice(open.lastIndex, t.index)); break; }
    }
  }
  return out;
}
const htmlWords = (html) => wordsIn(html.replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' '));

/** The elements of a canonical tree (every node a selector can name), each with its parent and words. */
function treeElements(tree) {
  const out = [];
  const visit = (n, parent) => {
    if (!n || typeof n !== 'object') return;
    const view = enscribeView(n);
    let here = parent;
    if (view) {
      // An element holds the words of its text and of its attributes' values: a path or an address the
      // construct gives reaches the output there (a bibliography's file, as its <library>'s src).
      const attrWords = [...Object.values(n.kwargs ?? {}), ...(n.positional ?? [])].filter((v) => typeof v === 'string').join(' ');
      here = { name: view.name, view, parent, words: new Set(wordsIn(`${wordsOf(n)} ${attrWords}`)) }; out.push(here);
    }
    for (const key of ['children', 'content']) if (Array.isArray(n[key])) for (const c of n[key]) visit(c, here);
  };
  visit(tree, null);
  return out;
}
const isUnder = (e, t) => { for (let p = e; p; p = p.parent) if (p === t) return true; return false; };
const depthOf = (e) => { let d = 0; for (let p = e.parent; p; p = p.parent) d++; return d; };

/**
 * The rule for one instance of the construct: at least one of its own words that reach the output
 * stands inside a target; and, of its own words inside that target, the lowest element holding
 * them all is the target or one directly inside it. null when it holds; otherwise why not.
 */
function wordRule(elements, isTarget, own, target) {
  const reached = own.filter((w) => elements.some((e) => e.words.has(w)));
  if (reached.length === 0) return `none of the construct's own words (${own.slice(0, 4).join(', ')}) is in the output`;
  let why = `none of the construct's own words (${reached.slice(0, 4).join(', ')}) stands inside a ${target}`;
  for (const t of elements) {
    if (!isTarget(t)) continue;
    const held = reached.filter((w) => t.words.has(w));
    if (held.length === 0) continue;
    let low = t;
    for (const e of elements) if (isUnder(e, t) && depthOf(e) > depthOf(low) && held.every((w) => e.words.has(w))) low = e;
    if (low === t || low.parent === t) return null;
    why = `the construct's words stand inside a ${target}, but the lowest element holding them all, ${low.name}, is further down than one element inside it`;
  }
  return why;
}

/** The rule where the target exists only in a render: its first half, read in the render's text. */
function wordRuleInRender(html, name, own) {
  const all = new Set(htmlWords(html));
  const reached = own.filter((w) => all.has(w));
  if (reached.length === 0) return `none of the construct's own words (${own.slice(0, 4).join(', ')}) is in what comes back`;
  return renderInner(html, name).some((inner) => { const ws = new Set(htmlWords(inner)); return reached.some((w) => ws.has(w)); })
    ? null : `none of the construct's own words (${reached.slice(0, 4).join(', ')}) stands inside a ${name} (read in the render)`;
}

/** Each instance of an export row's construct, as its own words: from the canonical tree, or, for
 *  a construct only the pipeline makes, from the render. */
function exportInstances(src, fromSel) {
  const whole = wordsIn(wordsOf(src.gate));
  const nodes = [...walkTree(src.gate)].filter((x) => meetsSelector(fromSel, enscribeView(x)));
  if (nodes.length > 0) return nodes.map((n) => ownWords(wordsIn(wordsOf(n)), whole));
  if (fromSel.classes.length > 0 || fromSel.attrs.length > 0) return [];
  const html = src.html();
  return renderInner(html, fromSel.name).map((inner) => ownWords(htmlWords(inner), htmlWords(html)));
}

/**
 * Hold one (row, check) pair to the word rule: it holds when it holds for one instance. A pair on
 * the list (WORD_RULE_LIST) is held by counting alone, and fails if the rule now holds it.
 */
function applyWordRule(key, check, instances, evaluate, broken) {
  if (countingPairs) WORD_RULE_SEEN.add(`${key} ${check}`);
  const usable = instances.filter((own) => own.length > 0);
  let why = usable.length === 0 ? 'the construct has no words of its own' : null;
  if (usable.length > 0) {
    for (const own of usable) { why = evaluate(own); if (why === null) break; }
  }
  const listed = WORD_RULE_LIST[key]?.[check];
  if (countingPairs && why === null && !listed) WORD_RULE_HELD.add(`${key} ${check}`);
  if (countingPairs && why !== null && !listed) WORD_RULE_FAILING.add(`${key} ${check}`);
  // The list's own truth is checked apart from the row: the registry, which excuses a failing
  // (row, check), must not excuse a wrong entry on the list.
  if (listed) {
    if (!countingPairs) return;
    if (why === null) WORD_LIST_PROBLEMS.push(`${key} [${check}] is on the word rule's list (${listed}), and the rule holds it: delete it from the list`);
    // W1 is a fact the guard can see: a construct listed as having no words of its own must have none.
    else if (listed === 'W1' && usable.length > 0) WORD_LIST_PROBLEMS.push(`${key} [${check}] is on the word rule's list as having no words of its own (W1), and the construct has words of its own`);
  } else if (why !== null) {
    broken[check].push(`the word rule: ${why}`);
  }
}

// ─── one row ──────────────────────────────────────────────────────────────────

/** The row's example in its frame: a frame of the row's own file (an inherited row keeps the
 *  frames of the file it comes from). A function replacer, so that `$$` in an example stays. */
function framed(table, direction, row, example = row.example) {
  return framedRowExample(table, direction, row, example);
}

/** `to` (or `back`) holds against the bare frame: more often than there, or at all when the bare
 *  frame itself holds the row's construct. A bare frame with no output counts as zero. */
const enough = (n, base, inFrame) => (inFrame ? n > 0 : n > base);

/** The choice check: `count(selector, output)` and `count(selector, bare frame's output)`. */
function checkChoice(table, row, count, countBare, inFrame, broken) {
  if (!row.choice) return;
  if (countingPairs) CHOICES_HELD.add(`${table.format} ${row.choice}`);
  const c = table.choices?.[row.choice];
  if (!c) { broken.choice.push(`the choice ${row.choice} is not in the table`); return; }
  for (const [key, o] of Object.entries(c.options)) {
    const n = count(o.selectors.writes);
    const base = countBare(o.selectors.writes);
    if (key === c.default) {
      if (!enough(n, base, inFrame)) broken.choice.push(`the default, ${key}, writes ${o.writes}, and there is none in the output`);
    } else if (n > base) {
      broken.choice.push(`${o.writes} is in the output: the option ${key} writes it, not the default (${c.default})`);
    }
  }
}

function checkExportRow(table, conv, row, dir, bare) {
  const broken = Object.fromEntries(CHECKS.map((c) => [c, []]));
  const probe = join(dir, 'probe.emd');
  writeFileSync(probe, framed(table, 'export', row));
  const src = source(probe);
  const frame = bare(row);

  // from
  const fromSel = row.selectors.from;
  if (countIn(src, fromSel) === 0) { broken.from.push(`the example holds no ${row.from}`); return broken; }
  const inFrame = frame.whole === true || (frame.src !== null && countIn(frame.src, fromSel) > 0);
  const words = constructWords(src, fromSel);

  // converter
  const out = join(dir, `export.${conv.extension}`);
  const ex = cli([conv.exportCommand, probe, '-o', out, '--quiet']);
  if (ex.code !== 0) {
    if (row.disposition !== 'none') broken.converter.push(`${conv.exportCommand} refused it (${norm(ex.stderr).slice(0, 120)})`);
    return broken;
  }
  const root = parseXml(readFileSync(out, 'utf8'));

  // valid
  const diagnostic = conv.validate ? conv.validate(out) : null;
  if (diagnostic !== null) {
    const first = diagnostic.split('\n').find((l) => /error/.test(l)) ?? diagnostic.split('\n')[0];
    broken.valid.push(`the output is not valid: ${norm(first.replace(/^[^:]*:\d+: /, '')).slice(0, 150)}`);
  }

  // to
  if (row.disposition === 'none') {
    if (root && words && norm(root.text).includes(words)) broken.to.push(`a none row, and its words are in the output ("${words.slice(0, 60)}")`);
  } else if (row.to === 'text') {
    if (!words) broken.to.push('`to: text`, and the construct has no words');
    else if (!root || !norm(root.text).includes(words)) broken.to.push(`\`to: text\`, and its words are not in the output ("${words.slice(0, 60)}")`);
    else if (wrapsExactly(root, words, true)) broken.to.push(`\`to: text\`, and an element wraps exactly its words ("${words.slice(0, 60)}")`);
  } else if (!enough(xmlElements(root, row.selectors.to).length, xmlElements(frame.xml, row.selectors.to).length, inFrame)) {
    broken.to.push(`${row.to} is not in the output${root ? '' : ' (the output is not XML)'}`);
  }
  const key = `${table.format} export ${row.id}`;
  const instances = exportInstances(src, fromSel);
  if (row.disposition !== 'none' && row.to !== 'text') {
    const els = root ? [...walkXml(root)].filter((e) => e !== root) : [];
    applyWordRule(key, 'to', instances, (own) => wordRule(els, (e) => meetsSelector(row.selectors.to, xmlView(e)), own, row.to), broken);
  }

  // choice
  checkChoice(table, row, (sel) => xmlElements(root, sel).length, (sel) => xmlElements(frame.xml, sel).length, inFrame, broken);

  // round trip and back
  if (row['round-trip'] === undefined) return broken;
  const backPath = join(dir, 'back.emd');
  const im = cli([conv.importCommand, out, '--emd', '-o', backPath, '--quiet']);
  const back = im.code === 0 && existsSync(backPath) ? source(backPath) : null;
  checkRoundTrip(table, row, { src, back, frame, inFrame, words, instances, failure: `${conv.importCommand} gave nothing back (exit ${im.code})` }, broken);
  return broken;
}

/**
 * The round trip of an export row (notes/specs/interchange.md, "The guard"): what an import of the
 * output gives back (`back`, null when it gives nothing), held to `round-trip` and `back`, and the word
 * rule for `back`. Shared by the JATS export rows and the export rows of Pandoc's tree.
 */
function checkRoundTrip(table, row, { src, back, frame, inFrame, words, instances, failure }, broken) {
  const rt = row['round-trip'];
  const fromSel = row.selectors.from;
  const key = `${table.format} export ${row.id}`;
  if (back === null) {
    if (rt !== 'none') broken['round trip'].push(failure);
    return;
  }
  const same = src.html() === back.html();

  // An attribute that does not come back (notes/specs/interchange.md, "The four dispositions"): on a
  // row whose `from` tests an attribute or a class and whose round trip maps, "the same construct"
  // is the same element rendering the same; an attribute that stays behind is named in the row's
  // note. Checked where the round trip is not a registered failure, so that it is measured.
  if (rt === 'maps' && countingPairs && !KNOWN_FAILURES[`${table.format} export ${row.id}`]?.['round trip']) {
    const tests = [...fromSel.attrs.map((a) => ({ label: a.name, sel: { name: fromSel.name, classes: [], attrs: [a] } })),
      ...fromSel.classes.map((c) => ({ label: c, sel: { name: fromSel.name, classes: [c], attrs: [] } }))];
    for (const t of tests) {
      const comesBack = [...walkTree(back.gate)].some((x) => meetsSelector(t.sel, enscribeView(x)));
      const named = new RegExp(`\\b${t.label.replace(/[^\w-]/g, '')}\\b`, 'i').test(row.note ?? '');
      if (!comesBack && !named) NOTE_PROBLEMS.push(`${table.format} export ${row.id}: \`${t.label}\` of ${row.from} does not come back, and the row's note does not say so`);
    }
  }
  const ownElement = row.selectors.back && sameName(row.selectors.back.name, fromSel.name);
  // A round trip is judged by the construct that comes back, with what the author typed on it, and by
  // the page (notes/specs/interchange.md, "The four dispositions"): what the row's `from` tests (an
  // attribute, a class) is what the author typed; where it does not come back, the loss is seen.
  const typedBack = ownElement && [...walkTree(back.gate)].some((x) => meetsSelector(fromSel, enscribeView(x)));
  if (rt === 'maps' && !same) broken['round trip'].push('`maps`, and the two documents do not render the same');
  if (rt === 'degrades' && same && typedBack) broken['round trip'].push(`\`degrades\`, and ${row.from} comes back, with what its \`from\` tests, and the two documents render the same`);
  if (rt === 'none') {
    if (words && norm(wordsOf(back.gate)).includes(words)) broken['round trip'].push(`none, and its words came back ("${words.slice(0, 60)}")`);
  } else if (row.back === 'text') {
    if (words && !norm(wordsOf(back.gate)).includes(words)) broken.back.push('`text`, and its words did not come back');
    else if (words && wrapsExactly(back.gate, words, false)) broken.back.push('`text`, and a node wraps exactly its words');
  } else if (!enough(countIn(back, row.selectors.back), frame.back ? countIn(frame.back, row.selectors.back) : 0, inFrame)) {
    broken.back.push(`no ${row.back} came back`);
  }
  if (rt !== 'none' && row.back !== 'text') {
    const backSel = row.selectors.back;
    const els = treeElements(back.gate);
    const inTree = els.some((e) => meetsSelector(backSel, e.view));
    const evaluate = inTree ? (own) => wordRule(els, (e) => meetsSelector(backSel, e.view), own, row.back)
      : backSel.classes.length === 0 && backSel.attrs.length === 0 ? (own) => wordRuleInRender(back.html(), backSel.name, own)
        : () => `no ${row.back} in the tree that comes back`;
    applyWordRule(key, 'back', instances, evaluate, broken);
  }
}

function checkImportRow(table, conv, row, dir, bare) {
  const broken = Object.fromEntries(CHECKS.map((c) => [c, []]));
  const probe = join(dir, `probe.${conv.extension}`);
  const text = framed(table, 'import', row);
  writeFileSync(probe, text);
  const frame = bare(row);

  // from
  const fromEls = xmlElements(parseXml(text), row.selectors.from);
  if (fromEls.length === 0) { broken.from.push(`the example holds no ${row.from}`); return broken; }
  const inFrame = frame.whole === true || xmlElements(frame.xml, row.selectors.from).length > 0;
  const words = norm(fromEls[0].text);

  // converter
  const backPath = join(dir, 'back.emd');
  const im = cli([conv.importCommand, probe, '--emd', '-o', backPath, '--quiet']);
  if (im.code !== 0 || !existsSync(backPath)) {
    if (row.disposition !== 'none') broken.converter.push(`${conv.importCommand} refused it (${norm(im.stderr).slice(0, 120)})`);
    return broken;
  }
  const got = source(backPath);
  const gotWords = norm(wordsOf(got.gate));

  // to
  if (row.disposition === 'none') {
    if (words && gotWords.includes(words)) broken.to.push(`a none row, and its words are in the output ("${words.slice(0, 60)}")`);
  } else if (row.to === 'text') {
    if (!words) broken.to.push('`to: text`, and the shape has no words');
    else if (!gotWords.includes(words)) broken.to.push(`\`to: text\`, and its words are not in the output ("${words.slice(0, 60)}")`);
    else if (wrapsExactly(got.gate, words, false)) broken.to.push(`\`to: text\`, and a node wraps exactly its words ("${words.slice(0, 60)}")`);
  } else if (!enough(countIn(got, row.selectors.to), frame.src ? countIn(frame.src, row.selectors.to) : 0, inFrame)) {
    broken.to.push(`no ${row.to} in the output`);
  }

  if (row.disposition !== 'none' && row.to !== 'text') {
    const srcRoot = parseXml(text);
    const instances = xmlElements(srcRoot, row.selectors.from).map((el) => ownWords(el.wordList, srcRoot.wordList));
    const toSel = row.selectors.to;
    const els = treeElements(got.gate);
    const inTree = els.some((e) => meetsSelector(toSel, e.view));
    const evaluate = inTree ? (own) => wordRule(els, (e) => meetsSelector(toSel, e.view), own, row.to)
      : toSel.classes.length === 0 && toSel.attrs.length === 0 ? (own) => wordRuleInRender(got.html(), toSel.name, own)
        : () => `no ${row.to} in the imported tree`;
    applyWordRule(`${table.format} import ${row.id}`, 'to', instances, evaluate, broken);
  }

  // choice
  checkChoice(table, row, (sel) => countIn(got, sel), (sel) => (frame.src ? countIn(frame.src, sel) : 0), inFrame, broken);
  return broken;
}

// ─── the table of Pandoc's tree ───────────────────────────────────────────────

// PANDOC'S TEXT (notes/specs/interchange.md, "The table of Pandoc's tree"): the kinds of node with no
// row, each with its reason. The list only shrinks: a kind here that has a row, or that no stored
// tree holds any more, fails.
const TEXT_KINDS_REASONS = { T1: "Pandoc's text: the words themselves, as character data is in XML" };
const TEXT_KINDS = { Str: 'T1', Space: 'T1', SoftBreak: 'T1' };


let ROW_TREES = null;
const rowTrees = () => (ROW_TREES ??= readRowTrees());
const rowKinds = (table) => new Set((table.import ?? []).map((r) => r.selectors.from.name));

/**
 * The main file of a row's framed example, as convertPandoc is given it (`source`): the name Pandoc's log
 * names the probe file by, and its text, from which where an entry stands and the comments are read. None
 * for a frame that is Pandoc's tree itself.
 */
function sourceOf(table, row, example) {
  const reader = readerOfFrame(row.frame, table);
  return reader === null ? undefined : { name: probeName(reader), text: framedPandocExample(table, row.frame, example) };
}

/** The Pandoc tree of a row's framed example (`example` '' for the bare frame): the stored tree,
 *  or, for a `tree` frame, the frame itself, read as it stands. */
function pandocTreeOf(table, row, example) {
  if (readerOfFrame(row.frame, table) === null) return JSON.parse(framedPandocExample(table, row.frame, example));
  // `treeOf`, on a row the guard changed to something false: the stored tree of another row.
  const key = example === '' ? rowTreeKey(table, 'frame', row.frame) : rowTreeKey(table, 'row', row.treeOf ?? row.id);
  const rec = rowTrees()[key];
  if (!rec) throw new Error(`no stored tree for ${key}: make them with node packages/cli/test/make-pandoc-trees.mjs --rows`);
  return rec.tree;
}

/** The words of a Pandoc node, or of a whole tree. */
function pandocText(x) {
  if (Array.isArray(x)) return x.map(pandocText).join(' ');
  if (!x || typeof x !== 'object') return '';
  switch (x.t) {
    case 'Str': case 'MetaString': return String(x.c);
    case 'Space': case 'SoftBreak': case 'LineBreak': return ' ';
    case 'Code': case 'Math': case 'RawInline': case 'CodeBlock': case 'RawBlock': return String(x.c[1]);
    case 'Meta': return pandocText(x.value);
    // A citation's own words are its items' prefixes and suffixes (its locators among them), not its
    // keys, nor the citation as the reader saw it written, which the pipeline prints again.
    case 'Cite': return x.c[0].map((cit) => `${pandocText(cit.citationPrefix)} ${pandocText(cit.citationSuffix)}`).join(' ');
    default:
  }
  let out = '';
  for (const v of Object.values(x.t === undefined ? x : { c: x.c })) if (v && typeof v === 'object') out += ` ${pandocText(v)}`;
  return out;
}

/**
 * A tree through the command line's own path after Pandoc: the importer, then writeImported, what
 * `import --emd` writes, beside the input (so a path the document names is written as it named it).
 * The reports are what the importer hands the diagnostics seam.
 */
function pandocRun(table, row, example, dir) {
  writeRowProbeFiles(dir);
  const ast = pandocTreeOf(table, row, example);
  const input = join(dir, 'probe.md');
  const reports = [];
  const tree = convertPandoc(structuredClone(ast), { table: table.format, source: sourceOf(table, row, example), onDropped: (what) => reports.push(String(what)) });
  const out = join(dir, 'back.emd');
  const file = new VFile({ path: input });
  writeFileSync(out, writeImported(tree, file, null));
  // What the run puts on the file as it writes (the serializer's account) is reported too: a loss
  // there is a loss no row's words say.
  for (const m of file.messages) reports.push(`${m.ruleId ?? m.source ?? 'message'}: ${m.reason}`);
  return { ast, src: source(out), reports };
}

/**
 * A row said on the page alone (`report: page`; notes/specs/interchange.md, "The four dispositions"): its example, in
 * the source's own markup, holds the construct; the reader hands over nothing of it (no value its markup holds is in
 * the example's tree: one that is, the run could say); and the run says nothing for it.
 */
function checkPageRow(table, row, dir, frame, broken) {
  const ast = pandocTreeOf(table, row, row.example);
  const held = xmlElements(parseXml(framedPandocExample(table, row.frame, row.example)), row.selectors.from);
  if (!held.length) { broken.from.push(`the example holds no ${row.from}`); return broken; }
  const tree = JSON.stringify([ast.meta, ast.blocks]);
  const values = held.flatMap((el) => [...walkXml(el)]).flatMap((el) => [...el.attrs.values(), ...el.wordList]).filter((v) => v.length > 1);
  const handed = values.filter((v) => tree.includes(v));
  if (handed.length) broken.report.push(`said on the page alone, and the reader hands it over (${JSON.stringify(handed.slice(0, 3))} in the example's tree): the run can say it`);
  const said = pandocRun(table, row, row.example, dir).reports.filter((r) => !frame.reports.includes(r));
  if (said.length) broken.report.push(`said on the page alone, and the run reports ${JSON.stringify(said.slice(0, 2)).slice(0, 140)}`);
  return broken;
}

function checkPandocRow(table, row, dir, bare) {
  const broken = Object.fromEntries(CHECKS.map((c) => [c, []]));
  const frame = bare(row);
  if (row.report === 'page') return checkPageRow(table, row, dir, frame, broken);

  // from: the nodes that take the row. The importer says which rows each node takes, its cases decided
  // (convertPandoc's onTaken), and the row's `from`, as given, must also see the node: by its view, or,
  // for a family's row (`Block`, `Inline`), by its kind having no row of its own.
  const fromSel = row.selectors.from;
  const ast = pandocTreeOf(table, row, row.example);
  const family = fromSel.name === 'Block' || fromSel.name === 'Inline';
  const kinds = rowKinds(table);
  // The messages of the rows the example's nodes take: a report one of them says is that row's.
  const takenMessages = new Set();
  const taking = (tree, example = false) => {
    const out = [];
    convertPandoc(structuredClone(tree), { table: table.format, source: sourceOf(table, row, example ? row.example : ''), onDropped: () => {},
      onTaken: (node, t) => {
        const all = [t.deciding, ...(t.also ?? []), ...t.adding];
        if (example) for (const r of all) if (r.message) takenMessages.add(r.message);
        if (!all.some((r) => r.id === row.id)) return;
        if (family ? !kinds.has(node.t) : meetsSelector(fromSel, pandocView(node))) out.push({ node });
      } });
    return out;
  };
  const nodes = taking(ast, true);
  if (nodes.length === 0) { broken.from.push(`the example holds no ${row.from}${row.variant ? ` whose case holds ("${row.variant}")` : ' that takes the row'}`); return broken; }
  const inFrameN = taking(frame.ast).length;
  const inFrame = inFrameN > 0;
  // A main row's example meets no row with a case of its kind, so every case has an example on which
  // it does not hold (notes/specs/interchange.md, "The table of Pandoc's tree").
  if (isMainRow(row)) {
    const cased = new Set();
    convertPandoc(structuredClone(ast), { table: table.format, source: sourceOf(table, row, row.example), onDropped: () => {}, onTaken: (node, t) => {
      if (node.t !== fromSel.name) return;
      for (const r of [t.deciding, ...(t.also ?? []), ...t.adding]) if (r.variant !== undefined) cased.add(r.id);
    } });
    if (cased.size) broken.from.push(`the main row's example meets ${[...cased].join(', ')}, a row with a case of its kind`);
  }

  // converter
  let run;
  try { run = pandocRun(table, row, row.example, dir); } catch (e) { broken.converter.push(`the importer threw (${e?.message ?? e})`); return broken; }
  const got = run.src;
  const words = norm(pandocText(nodes[0].node));
  const gotWords = norm(wordsOf(got.gate));

  // to
  if (row.disposition === 'none') {
    if (words && gotWords.includes(words)) broken.to.push(`a none row, and its words are in the output ("${words.slice(0, 60)}")`);
  } else if (row.to === 'text') {
    if (!words) broken.to.push('`to: text`, and the shape has no words');
    else if (!gotWords.includes(words)) broken.to.push(`\`to: text\`, and its words are not in the output ("${words.slice(0, 60)}")`);
    // A mark the row's line holds inside the package's own link (`\href`; "The macro file", condition 2): that link, to the
    // line's address with the words in it, is the line's, not the row's element, and wraps the words (`\email`, #908).
    else if (wrapsExactly(got.gate, words, false, /\\href\{([^{}]+)\}/.exec(row.macro ?? '')?.[1].replaceAll('#1', words) ?? null)) broken.to.push(`\`to: text\`, and a node wraps exactly its words ("${words.slice(0, 60)}")`);
  } else if (!enough(countIn(got, row.selectors.to), countIn(frame.src, row.selectors.to), inFrame)) {
    broken.to.push(`no ${row.to} in the output`);
  }
  if (row.disposition !== 'none' && row.to !== 'text') {
    const whole = wordsIn(pandocText(ast));
    const instances = nodes.map((x) => ownWords(wordsIn(pandocText(x.node)), whole));
    const toSel = row.selectors.to;
    const els = treeElements(got.gate);
    const inTree = els.some((e) => meetsSelector(toSel, e.view));
    // A target that holds no words at all in the canonical tree has its words made by the pipeline (a
    // citation prints from the library, with its items' prefixes and locators): for it alone, the
    // rule's first half is read in the render (notes/specs/interchange.md, "The guard").
    const targets = els.filter((e) => meetsSelector(toSel, e.view));
    const wordless = targets.length > 0 && targets.every((e) => e.words.size === 0);
    const inTreeRule = (own) => {
      const why = wordRule(els, (e) => meetsSelector(toSel, e.view), own, row.to);
      if (why === null || !wordless) return why;
      return wordRuleInRender(got.html(), toSel.name, own) === null ? null : why;
    };
    const evaluate = inTree ? inTreeRule
      : toSel.classes.length === 0 && toSel.attrs.length === 0 ? (own) => wordRuleInRender(got.html(), toSel.name, own)
        : () => `no ${row.to} in the imported tree`;
    applyWordRule(`${table.format} import ${row.id}`, 'to', instances, evaluate, broken);
  }

  // report: what the run reports, the bare frame's reports set aside. The main row of the metadata names
  // the entries it takes after its message; such a line says the row's message (sayingOf), and must name
  // exactly the example's entries that take the row.
  const raw = [...run.reports];
  for (const r of frame.reports) { const i = raw.indexOf(r); if (i >= 0) raw.splice(i, 1); }
  const own = raw.map(sayingOf);
  if (fromSel.name === 'Meta' && isMainRow(row)) {
    const line = fieldsLine(row.message, nodes.map(({ node }) => node.key));
    if (!raw.includes(line)) broken.report.push(`the run does not name the fields in one line, ${JSON.stringify(line)}; it reports ${JSON.stringify(raw.slice(0, 2)).slice(0, 140)}`);
  }
  const messages = new Set((table.import ?? []).map((r) => r.message).filter(Boolean));
  const stray = own.filter((r) => !messages.has(r));
  if (stray.length && row.disposition !== 'maps') broken.report.push(`the run reports what is no row's message: ${JSON.stringify(stray.slice(0, 2)).slice(0, 140)}`);
  if (row.disposition === 'maps') {
    // Reported for a node that takes only `maps` rows: no row a node of the example takes says it.
    const unsaid = own.filter((r) => !takenMessages.has(r));
    if (unsaid.length) broken.report.push(`a maps row, and the run reports ${JSON.stringify(unsaid.slice(0, 2)).slice(0, 140)}`);
  } else {
    const n = own.filter((r) => r === row.message).length;
    // Each node that takes the row says it once; a `summary` row once a run.
    const want = row.report === 'summary' ? 1 : nodes.length - inFrameN;
    if (n !== want) broken.report.push(`its message is reported ${n} time${n === 1 ? '' : 's'}, not ${want}${own.length ? `; the run reports ${JSON.stringify(own.slice(0, 2)).slice(0, 140)}` : ''}`);
  }
  return broken;
}

/** The command that makes every stored tree again, with the Pandoc of the machine it runs on. */
const REMAKE_EVERY_TREE = 'node packages/cli/test/make-pandoc-trees.mjs';

/** A path inside the repository, as a problem names it. */
const repoPath = (path) => path.slice(path.lastIndexOf('packages/cli/test/'));

/**
 * Every stored tree, the read-back corpus's and the rows', with the version of the Pandoc that made it:
 * `{ where, pandoc }`. A row's tree is named by the rows' file and its key.
 */
function storedTreeVersions() {
  return [
    ...storedTrees().map((path) => ({ where: repoPath(path), pandoc: JSON.parse(readFileSync(path, 'utf8')).pandoc })),
    ...Object.entries(rowTrees()).map(([key, rec]) => ({ where: `${repoPath(ROW_TREES_PATH)} (${key})`, pandoc: rec.pandoc })),
  ];
}

/**
 * One Pandoc made every stored tree (notes/specs/interchange.md, "Pandoc's kinds and the stored trees").
 * A tree is compared with a fresh run only where this machine has the Pandoc that made it, so trees of
 * two Pandocs would stand side by side, each holding its own Pandoc's reading. The problems, as messages:
 * none; or one naming the versions and the command that makes every tree again, then one for each tree
 * made by a Pandoc other than the one that made the most of them.
 */
function versionProblems(trees) {
  const byVersion = new Map();
  for (const { where, pandoc } of trees) {
    if (!byVersion.has(pandoc)) byVersion.set(pandoc, []);
    byVersion.get(pandoc).push(where);
  }
  if (byVersion.size < 2) return [];
  const [[most], ...others] = [...byVersion].sort(([va, a], [vb, b]) => b.length - a.length || String(va).localeCompare(String(vb)));
  const counts = [...byVersion].map(([version, wheres]) => `Pandoc ${version}: ${wheres.length}`).join(', ');
  return [
    `the stored trees were made by more than one Pandoc (${counts}): make every stored tree again with one Pandoc, with ${REMAKE_EVERY_TREE}`,
    ...others.flatMap(([version, wheres]) => wheres.map((where) => `${where}: made by Pandoc ${version}, and the most by Pandoc ${most}`)),
  ];
}

/**
 * The stored trees of the tables that read Pandoc's tree, held to their framed examples (and to a fresh
 * run, where this machine has the Pandoc that made them); every stored tree (the read-back corpus's and
 * the rows') held to having been made by one Pandoc; and every kind of node in any stored tree held to
 * the rows. The problems, as messages.
 */
// ─── the export rows of Pandoc's tree (#536) ──────────────────────────────────

/** The elements of a Pandoc tree a selector can name, each with its parent and words: the document
 *  itself (`Pandoc`), each entry of its metadata (`Meta`), and each node of its blocks. */
function pandocElements(tree) {
  const out = [];
  const root = { name: 'Pandoc', view: { name: 'Pandoc', classes: [], attrs: new Map() }, parent: null,
    words: new Set(wordsIn(`${pandocText(Object.values(tree.meta ?? {}))} ${pandocText(tree.blocks)}`)) };
  out.push(root);
  for (const [key, value] of Object.entries(tree.meta ?? {})) {
    const node = { t: 'Meta', key, value };
    out.push({ name: 'Meta', view: pandocView(node), parent: root, words: new Set(wordsIn(pandocText(value))) });
    // An entry of a map in the metadata, as the export names it (`crossref:chapters`, writeOption).
    if (value?.t === 'MetaMap') {
      for (const [inner, v] of Object.entries(value.c ?? {})) {
        out.push({ name: 'Meta', view: pandocView({ t: 'Meta', key: `${key}:${inner}`, value: v }), parent: root, words: new Set(wordsIn(pandocText(v))) });
      }
    }
  }
  const visit = (x, parent) => {
    if (Array.isArray(x)) { for (const y of x) visit(y, parent); return; }
    if (!x || typeof x !== 'object') return;
    let here = parent;
    if (typeof x.t === 'string' && PANDOC_KINDS.includes(x.t)) {
      here = { name: x.t, view: pandocView(x), parent, words: new Set(wordsIn(pandocText(x))) };
      out.push(here);
    }
    for (const v of Object.values(x)) if (v && typeof v === 'object') visit(v, here);
  };
  visit(tree.blocks, root);
  return out;
}

/** What is wrong with a tree as Pandoc's types state it (the importer's schema): [] when nothing. */
function pandocTreeProblems(tree) {
  const problems = [];
  if (JSON.stringify(tree['pandoc-api-version']) !== JSON.stringify([...PANDOC_API_VERSION])) problems.push(`the tree names pandoc-types ${JSON.stringify(tree['pandoc-api-version'])}`);
  for (const { node, family } of pandocNodes(tree)) {
    if (family === 'Meta') continue;
    if (!PANDOC_KINDS.includes(node.t)) problems.push(`a node of no kind of Pandoc's types: ${String(node.t)}`);
    else if ((family === 'Block') !== BLOCK_KINDS.has(node.t)) problems.push(`a ${node.t} where ${family === 'Block' ? 'a block' : 'an inline'} stands`);
  }
  return problems;
}

/**
 * An export row's example, in its frame, through the command line's own first two steps (the
 * exporter): the tree, the rows each node takes and what the run reports; and its round trip, that
 * tree through the importer and writeImported, as `import --emd` writes it.
 */
function pandocExportRun(table, row, example, dir) {
  const { tree, error, reports, taken, probe } = exportedTree(table, framed(table, 'export', row, example), dir);
  // What comes back: for a table whose rows also run through its format's file (LaTeX's own rows), the
  // tree Pandoc's reader read from the file Pandoc's writer made of this tree, stored, read by the
  // table `enscribe import` reads that file by; else this tree, read by the row's table. A stored round
  // trip missing or made from another tree is a problem of the stored trees (checkPandocTrees).
  let read = tree;
  let readBy = table.format;
  let written = null;
  if (tree && WRITTEN_TABLES.includes(table.format) && !row.inherited) {
    const rec = rowTrees()[exportTripKey(table, row, example)];
    const fresh = rec && rec['tree-sha256'] === exportTreeSha256(tree);
    read = fresh ? rec.tree : null;
    written = fresh ? rec.written : null;
    readBy = tableFor(`probe.${PANDOC_WRITERS[table.format].extension}`);
  } else if (tree && table.format === 'pandoc' && !row.inherited && holdsLatexPieces(tree)) {
    // The LaTeX the export writes is read as the import of a Markdown file reads it ("LaTeX written in Markdown"), stored.
    const rec = rowTrees()[exportTripKey(table, row, example)];
    read = rec && rec['tree-sha256'] === exportTreeSha256(tree) ? rec.tree : null;
  }
  let back = null;
  if (read) {
    const main = written === null ? undefined : { name: `probe.${PANDOC_WRITERS[table.format].extension}`, text: written };
    const imported = convertPandoc(structuredClone(read), { table: readBy, source: main, onDropped: () => {} });
    const backPath = join(dir, 'back.emd');
    writeFileSync(backPath, writeImported(imported, new VFile({ path: join(dir, 'back.md') }), null));
    back = source(backPath);
  }
  return { src: source(probe), tree, error, reports, taken, back, written };
}

function checkPandocExportRow(table, row, dir, bare) {
  const broken = Object.fromEntries(CHECKS.map((c) => [c, []]));
  const frame = bare(row);
  const run = pandocExportRun(table, row, row.example, dir);
  const src = run.src;
  const fromSel = row.selectors.from;

  // from: the example holds the construct (in the canonical tree, or for an element the pipeline makes,
  // in its render); where the exporter ran, a node of it takes the row, its case decided.
  if (countIn(src, fromSel) === 0) { broken.from.push(`the example holds no ${row.from}`); return broken; }
  const taking = (taken) => taken.filter(({ node, t }) => (t.deciding?.id === row.id || t.adding.some((r) => r.id === row.id)) && meetsSelector(fromSel, enscribeView(node)));
  const inFrame = frame.whole === true || (frame.src !== null && countIn(frame.src, fromSel) > 0);
  const words = constructWords(src, fromSel);

  // converter
  if (!run.tree) {
    if (row.disposition !== 'none') broken.converter.push(`the exporter refused it (${norm(String(run.error?.message ?? run.error)).slice(0, 140)})`);
    return broken;
  }
  // A row with a case: a node of the example takes it, its case decided by the exporter. (A row with
  // none is met by its selector alone: what a builder is built from, a term or an author's name, takes
  // no row of its own, and an element the pipeline makes is in no canonical tree.)
  const nodes = taking(run.taken);
  if (row.variant !== undefined && nodes.length === 0) broken.from.push(`no node of the example takes the row (its case: "${row.variant}")`);
  if (isMainRow(row)) {
    const cased = new Set();
    for (const { node, t } of run.taken) {
      if (!meetsSelector(fromSel, enscribeView(node))) continue;
      for (const r of [t.deciding, ...t.adding]) if (r?.variant !== undefined) cased.add(r.id);
    }
    if (cased.size) broken.from.push(`the main row's example meets ${[...cased].join(', ')}, a row with a case of its kind`);
  }

  // valid
  for (const p of pandocTreeProblems(run.tree)) broken.valid.push(`the tree is not Pandoc's: ${p}`);

  // The file the format's writer made (LaTeX's own rows): the construct's words reach it, unless its row
  // writes nothing of it, or the word rule's list says its words are written elsewhere (W5, W6, W7).
  if (run.written !== null && row.disposition !== 'none' && !WORDS_ELSEWHERE.has(WORD_RULE_LIST[`${table.format} export ${row.id}`]?.to)) {
    const inFile = new Set(wordsIn(run.written.toLowerCase()));
    const missing = wordsIn(words).filter((w) => !inFile.has(w));
    if (missing.length) broken.to.push(`its words do not reach the file Pandoc's writer makes (${[...new Set(missing)].slice(0, 4).join(', ')})`);
  }
  // to
  const els = pandocElements(run.tree);
  const treeWords = norm(pandocText(Object.values(run.tree.meta ?? {})) + ' ' + pandocText(run.tree.blocks));
  if (row.disposition === 'none') {
    if (words && treeWords.includes(words)) broken.to.push(`a none row, and its words are in the tree ("${words.slice(0, 60)}")`);
  } else if (row.to === 'text') {
    if (!words) broken.to.push('`to: text`, and the construct has no words');
    else if (!treeWords.includes(words)) broken.to.push(`\`to: text\`, and its words are not in the tree ("${words.slice(0, 60)}")`);
    else {
      // An element round exactly its words (a paragraph, the document and a word are not wrappers).
      const own = new Set(wordsIn(words));
      const wraps = els.some((e) => !['Pandoc', 'Meta', 'Para', 'Plain', 'Str'].includes(e.name) && e.words.size === own.size && [...own].every((w) => e.words.has(w)));
      if (wraps) broken.to.push(`\`to: text\`, and an element wraps exactly its words ("${words.slice(0, 60)}")`);
    }
  } else {
    // The document itself (`Pandoc`) is in every tree once, the bare frame's too: it is counted at all.
    const count = (list) => list.filter((e) => meetsSelector(row.selectors.to, e.view)).length;
    const once = row.selectors.to.name === 'Pandoc';
    if (!enough(count(els), frame.tree ? count(pandocElements(frame.tree)) : 0, inFrame || once)) broken.to.push(`${row.to} is not in the tree`);
  }
  // choice: the default's `writes` is in the tree, and no other option's.
  const bareEls = frame.tree ? pandocElements(frame.tree) : [];
  checkChoice(table, row, (sel) => els.filter((e) => meetsSelector(sel, e.view)).length, (sel) => bareEls.filter((e) => meetsSelector(sel, e.view)).length, inFrame, broken);
  const key = `${table.format} export ${row.id}`;
  const instances = exportInstances(src, fromSel);
  if (row.disposition !== 'none' && row.to !== 'text') {
    applyWordRule(key, 'to', instances, (own) => wordRule(els, (e) => meetsSelector(row.selectors.to, e.view), own, row.to), broken);
  }

  // report: what the run reports, the bare frame's reports set aside
  const own = [...run.reports];
  for (const r of frame.reports ?? []) { const i = own.indexOf(r); if (i >= 0) own.splice(i, 1); }
  const messages = new Set((table.export ?? []).map((r) => r.message).filter(Boolean));
  const takenMessages = new Set(run.taken.flatMap(({ t }) => [t.deciding, ...t.adding].map((r) => r?.message).filter(Boolean)));
  const stray = own.filter((r) => !messages.has(r));
  if (stray.length) broken.report.push(`the run reports what is no row's message: ${JSON.stringify(stray.slice(0, 2)).slice(0, 140)}`);
  if (row.disposition === 'maps' || row.disposition === 'choice') {
    const unsaid = own.filter((r) => !takenMessages.has(r));
    if (unsaid.length) broken.report.push(`a maps row, and the run reports ${JSON.stringify(unsaid.slice(0, 2)).slice(0, 140)}`);
  } else {
    // Each node that takes a row saying this message says it once (an alias's row and its element's say
    // the same words); a `summary` row once a run.
    const n = own.filter((r) => r === row.message).length;
    const saying = (taken) => taken.filter(({ node, t }) => meetsSelector(fromSel, enscribeView(node)) && [t.deciding, ...t.adding].some((r) => r?.message === row.message)).length;
    const want = row.report === 'summary' ? 1 : saying(run.taken) - saying(frame.taken ?? []);
    if (n !== want) broken.report.push(`its message is reported ${n} time${n === 1 ? '' : 's'}, not ${want}${own.length ? `; the run reports ${JSON.stringify(own.slice(0, 2)).slice(0, 140)}` : ''}`);
  }

  // round trip and back
  checkRoundTrip(table, row, { src, back: run.back, frame, inFrame, words, instances, failure: 'the importer gave nothing back' }, broken);
  return broken;
}

function checkPandocTrees(tables) {
  const problems = [];
  const trees = rowTrees();
  const jobs = tables.flatMap((table) => rowTreeJobs(table));
  const here = pandocVersion();
  const notCompared = {};
  for (const job of jobs) {
    const rec = trees[job.key];
    if (!rec) { problems.push(`${job.key} has no stored tree`); continue; }
    if (rec['source-sha256'] !== textSha256(job.text)) { problems.push(`${job.key}: its framed example changed after its tree was made`); continue; }
    if (rec.from !== job.reader) { problems.push(`${job.key}: its tree was read with -f ${rec.from}, and its frame is read with -f ${job.reader}`); continue; }
    if ((rec['reader-sha256'] ?? null) !== readerSha256(job.reader)) { problems.push(`${job.key}: its tree was made by another version of the reader ${job.reader}`); continue; }
    if ((rec['media-filter-sha256'] ?? null) !== mediaFilterSha256(job.reader)) { problems.push(`${job.key}: its tree was made with another version of the filter that writes out the pictures a file holds`); continue; }
    if ((rec['left-out-filter-sha256'] ?? null) !== leftOutFilterSha256(job.reader)) { problems.push(`${job.key}: its tree was made with another version of the filter that says what Pandoc leaves out of a Word file`); continue; }
    if ((rec['pieces-sha256'] ?? null) !== piecesSha256(job.reader, rec.tree, job.table)) { problems.push(`${job.key}: the LaTeX or the attributes' Markdown written in its example was read by another version of the filters or the macro file, or not read`); continue; }
    if (!Array.isArray(rec.tree?.log)) { problems.push(`${job.key}: its tree was made before Pandoc's log was kept beside it`); continue; }
    if ((rec['macros-sha256'] ?? null) !== macrosSha256(job.table, textUses(job.reader, job.text))) { problems.push(`${job.key}: its tree was read with another macro file than its table's`); continue; }
    if ((rec['restated-sha256'] ?? null) !== restatedTextSha256(job.reader, job.text)) { problems.push(`${job.key}: its tree was made of other restated forms than the importer gives Pandoc now`); continue; }
    if (rec.pandoc !== here) { notCompared[rec.pandoc] = (notCompared[rec.pandoc] ?? 0) + 1; continue; }
    if (JSON.stringify(makeTextTree(job.text, job.reader, job.table).tree) !== JSON.stringify(rec.tree)) problems.push(`${job.key}: Pandoc ${here} gives another tree now`);
  }
  const keys = new Set(jobs.map((j) => j.key));
  // The stored round trips of the export rows of a table whose rows also run through its format's file:
  // each made from the tree the exporter gives now, and, where this machine has the Pandoc that made it,
  // the file and the tree read back that Pandoc gives now.
  const tripWork = mkdtempSync(join(tmpdir(), 'enscribe-export-trips-'));
  try {
    for (const job of exportTripJobs()) {
      const dir = join(tripWork, job.key.replace(/\W+/g, '-'));
      mkdirSync(dir, { recursive: true });
      const { tree } = exportedTree(job.table, framed(job.table, 'export', job.row, job.example), dir);
      const rec = trees[job.key];
      if (!tree) { if (rec) problems.push(`${job.key}: a stored round trip, and the exporter refuses the example`); continue; }
      keys.add(job.key);
      if (!rec) { problems.push(`${job.key} has no stored round trip through the file Pandoc's writer makes`); continue; }
      if (rec['tree-sha256'] !== exportTreeSha256(tree)) { problems.push(`${job.key}: the exporter gives another tree than the one its stored round trip was made from`); continue; }
      if ((rec['reader-sha256'] ?? null) !== readerSha256(rec.from)) { problems.push(`${job.key}: its file was read back by another version of the reader ${rec.from}`); continue; }
      if (!Array.isArray(rec.tree?.log)) { problems.push(`${job.key}: its tree read back was made before Pandoc's log was kept beside it`); continue; }
      if ((rec['macros-sha256'] ?? null) !== macrosSha256(tableFor(`probe.${PANDOC_WRITERS[job.table.format].extension}`), textUses(rec.from, rec.written))) { problems.push(`${job.key}: its file was read back with another macro file than its table's`); continue; }
      if ((rec['restated-sha256'] ?? null) !== restatedTextSha256(rec.from, rec.written)) { problems.push(`${job.key}: its file was read back with other restated forms than the importer gives Pandoc now`); continue; }
      if (rec.pandoc !== here) { notCompared[rec.pandoc] = (notCompared[rec.pandoc] ?? 0) + 1; continue; }
      const now = makeExportTrip(job.table, tree);
      if (now.written !== rec.written || JSON.stringify(now.tree) !== JSON.stringify(rec.tree)) problems.push(`${job.key}: Pandoc ${here} writes another file, or reads another tree back, now`);
    }
    for (const job of piecesTripJobs()) {
      const dir = join(tripWork, job.key.replace(/\W+/g, '-'));
      mkdirSync(dir, { recursive: true });
      const { tree } = exportedTree(job.table, framed(job.table, 'export', job.row, job.example), dir);
      const rec = trees[job.key];
      if (!tree || !holdsLatexPieces(tree)) { if (rec) problems.push(`${job.key}: a stored round trip, and the exporter gives no LaTeX to read`); continue; }
      keys.add(job.key);
      if (!rec) { problems.push(`${job.key} has no stored round trip of the LaTeX its export writes`); continue; }
      if (rec['tree-sha256'] !== exportTreeSha256(tree)) { problems.push(`${job.key}: the exporter gives another tree than the one its stored round trip was made from`); continue; }
      if ((rec['pieces-sha256'] ?? null) !== piecesSha256('markdown', rec.tree)) { problems.push(`${job.key}: its LaTeX or its attributes' Markdown was read by another version of the filters or the macro file`); continue; }
      if (rec.pandoc !== here) { notCompared[rec.pandoc] = (notCompared[rec.pandoc] ?? 0) + 1; continue; }
      if (JSON.stringify(makePiecesTrip(tree).tree) !== JSON.stringify(rec.tree)) problems.push(`${job.key}: Pandoc ${here} reads its LaTeX otherwise now`);
    }
  } finally {
    rmSync(tripWork, { recursive: true, force: true });
  }
  for (const key of Object.keys(trees)) if (!keys.has(key)) problems.push(`${key}: a stored tree for no row or frame of a table`);
  for (const [version, n] of Object.entries(notCompared)) {
    console.log(`interchange rows: ${n} stored trees of the table of Pandoc's tree were made with Pandoc ${version}; this machine has ${here ? `Pandoc ${here}` : 'no Pandoc'}: not compared with a fresh run`);
  }
  problems.push(...versionProblems(storedTreeVersions()));

  const kinds = new Set(tables.flatMap((table) => [...rowKinds(table)]));
  for (const kind of PANDOC_KINDS) {
    if (!kinds.has(kind) && !TEXT_KINDS[kind]) problems.push(`the kind ${kind} of Pandoc's schema has no row of the table of Pandoc's tree, and is not Pandoc's text`);
  }
  const seen = new Map();
  const sources = [
    ...storedTrees().map((path) => [path.slice(path.indexOf('fixtures/'), -TREE_SUFFIX.length), JSON.parse(readFileSync(path, 'utf8')).tree]),
    ...Object.entries(trees).map(([key, rec]) => [key, rec.tree]),
  ];
  for (const [where, tree] of sources) for (const { node } of pandocNodes(tree)) if (!seen.has(node.t)) seen.set(node.t, where);
  for (const [kind, where] of seen) {
    if (!kinds.has(kind) && !TEXT_KINDS[kind]) problems.push(`the kind ${kind} (in ${where}) has no row of the table of Pandoc's tree, and is not Pandoc's text`);
    if (kind !== 'Meta' && !PANDOC_KINDS.includes(kind)) problems.push(`the kind ${kind} (in ${where}) is not in the importer's schema of Pandoc's tree (PANDOC_CONTENT in pandoc-import.js): what it holds is not read`);
  }
  // A kind of text keeps no main row in any table; a table that extends Pandoc's may give it a row with a case (R
  // Markdown's word that holds `\@ref(…)`), which leaves it text ("Pandoc's text has no row"). The table of Pandoc's
  // tree names the same kinds (`text`), which the loader reads: the two lists agree.
  const mainKinds = new Set(tables.flatMap((table) => (table.import ?? []).filter(isMainRow).map((r) => r.selectors.from.name)));
  if (JSON.stringify([...(INTERCHANGE.pandoc.text ?? [])].sort()) !== JSON.stringify(Object.keys(TEXT_KINDS).sort())) {
    problems.push(`the table of Pandoc's tree names its text ${JSON.stringify(INTERCHANGE.pandoc.text)}, and TEXT_KINDS ${JSON.stringify(Object.keys(TEXT_KINDS))}: they agree`);
  }
  for (const [kind, reason] of Object.entries(TEXT_KINDS)) {
    if (!TEXT_KINDS_REASONS[reason]) problems.push(`${kind}: the reason ${reason} is not one of TEXT_KINDS_REASONS`);
    if (mainKinds.has(kind)) problems.push(`${kind} has a row of its own now: delete it from TEXT_KINDS`);
    if (!seen.has(kind)) problems.push(`${kind} is in no stored tree: delete it from TEXT_KINDS`);
  }
  const withRow = [...seen.keys()].filter((k) => kinds.has(k)).length;
  console.log(`pandoc's kinds: ${PANDOC_KINDS.length} in the schema, ${seen.size} in ${sources.length} stored trees (with the metadata's); ${withRow} found with a row, ${seen.size - withRow} Pandoc's text (${Object.keys(TEXT_KINDS).join(', ')})`);
  return problems;
}

/**
 * A table's labels whose Enscribe prefix is not one a <xref> knows (DEFAULT_PREFIXES), as messages. A table
 * whose labels are renamed by their target (`labels: target`) names no prefix here: the prefixes are the
 * vocabulary's `id_prefix`, which the engine's own test holds to DEFAULT_PREFIXES.
 */
function labelProblems(table) {
  // A prefix that maps to nothing (a kind with no element) names no prefix of Enscribe's. A table with a map and
  // `target` (the R Markdown table's, #838) is held by its map.
  return Object.entries(labelRules(table.labels).map ?? {}).filter(([, ours]) => ours !== null && !Object.hasOwn(DEFAULT_PREFIXES, ours.replace(/:$/, '')))
    .map(([theirs, ours]) => `${table.format}: the label prefix "${theirs}" is renamed "${ours}", which no <xref> knows`);
}

// ─── the guard ────────────────────────────────────────────────────────────────

/**
 * The check that one Pandoc made every stored tree, held by the stored trees changed to something
 * false: with one fixture's tree and one row's tree marked as made by another Pandoc, it names those
 * two, the version, and the command that makes the trees again, and no tree of the other version;
 * with every tree of one version, it finds nothing.
 */
function checkOnePandocShown() {
  const one = storedTreeVersions().map((t) => ({ ...t, pandoc: 'one' }));
  assert.deepEqual(versionProblems(one), [], 'interchange rows: the check that one Pandoc made every stored tree finds a problem in trees all of one version');
  const fixture = one.findIndex((t) => t.where.endsWith(TREE_SUFFIX));
  const row = one.findIndex((t) => !t.where.endsWith(TREE_SUFFIX));
  assert.ok(fixture >= 0 && row >= 0, 'interchange rows: there are stored trees beside the fixtures and of the rows');
  const mixed = one.map((t, i) => (i === fixture || i === row ? { ...t, pandoc: 'other' } : t));
  const problems = versionProblems(mixed);
  const text = problems.join('\n');
  assert.ok(problems.length > 0, 'interchange rows: stored trees made by two Pandocs pass the check that one Pandoc made them all');
  for (const i of [fixture, row]) {
    assert.ok(problems.some((p) => p.includes(mixed[i].where) && p.includes('other')), `interchange rows: the check does not name ${mixed[i].where}, made by another Pandoc: ${text}`);
  }
  assert.ok(!problems.some((p) => p.includes(mixed.find((t, i) => i !== fixture && i !== row).where)), `interchange rows: the check names a tree made by the Pandoc that made the most: ${text}`);
  assert.ok(text.includes('node packages/cli/test/make-pandoc-trees.mjs'), `interchange rows: the check does not name the command that makes the trees again: ${text}`);
  console.log('PASS: a stored tree beside a fixture and a row\'s stored tree made by another Pandoc than the rest are named, with the command that makes the trees again; trees of one Pandoc pass');
}

/**
 * The importer's checks on loading the table of Pandoc's tree (notes/specs/interchange.md, "How rows
 * combine on one node" and "The table of Pandoc's tree"), each held by a table changed to something
 * false: the importer must refuse it, naming the rows. The real table loads, or the importer could not
 * be imported at all.
 */
function checkImporterLoad() {
  const rows = INTERCHANGE.pandoc.import;
  const row = (id) => rows.find((r) => r.id === id);
  const refuses = (label, table, cases, names) => {
    let message = null;
    try { loadPandocRows(table, cases); } catch (e) { message = e.message; }
    assert.ok(message !== null, `interchange rows: the importer loads a table with ${label}`);
    for (const n of names) assert.ok(message.includes(n), `interchange rows: the importer refuses ${label}, but does not name ${n}: ${message}`);
  };
  // Two deciding rows of one rank, deciding differently, whose selectors do not exclude each other.
  const header2 = row('header-2');
  refuses('a tie between two deciding rows', [...rows, { ...header2, id: 'header-2-false', to: 'sub-sub-section',
    selectors: { ...header2.selectors, to: { name: 'sub-sub-section', classes: [], attrs: [] } } }], PANDOC_CASES, ['header-2', 'header-2-false']);
  // Two rows with cases, of different ranks, deciding differently: a case cannot be shown to exclude another.
  const nested = row('header-nested');
  refuses('two rows with cases that decide differently', [...rows, { ...nested, id: 'header-probe-false', from: 'Header.probe', to: 'hr',
    selectors: { from: { name: 'Header', classes: ['probe'], attrs: [] }, to: { name: 'hr', classes: [], attrs: [] } } }],
  { ...PANDOC_CASES, 'header-probe-false': () => true }, ['header-nested', 'header-probe-false']);
  // Two rows of one rank deciding one element with different dispositions: the order would decide whether a loss is reported.
  refuses('two rows of one rank with different dispositions', [...rows, { ...nested, id: 'header-nested-false', disposition: 'maps', message: undefined }],
    { ...PANDOC_CASES, 'header-nested-false': () => true }, ['header-nested', 'header-nested-false']);
  // Two adding rows setting one attribute to different values.
  const unnumbered = row('header-unnumbered');
  refuses('two adding rows that set one attribute differently', [...rows, { ...unnumbered, id: 'header-numbered-false', from: 'Header.numbered',
    to: 'section[numbered=true]', selectors: { from: { name: 'Header', classes: ['numbered'], attrs: [] },
      to: { name: 'section', classes: [], attrs: [{ name: 'numbered', op: '=', value: 'true' }] } } }], PANDOC_CASES, ['header-unnumbered', 'header-numbered-false']);
  // A row with a case the importer has none for; a case that names no such row.
  const { 'header-attributes': _attributes, ...withoutAttributes } = PANDOC_CASES;
  refuses('a row with a case the importer does not have', rows, withoutAttributes, ['header-attributes']);
  refuses('a case that names no row', rows, { ...PANDOC_CASES, 'header-sideways': () => true }, ['header-sideways']);
  // `[level>=4]` does not exclude `[level=5]`, nor another `>=`: two rows of one rank deciding
  // differently from header-deep tie.
  const deep = row('header-deep');
  const deciding = (id, from, attr) => ({ ...header2, id, from, to: 'sub-section',
    selectors: { from: { name: 'Header', classes: [], attrs: [attr] }, to: { name: 'sub-section', classes: [], attrs: [] } } });
  assert.ok(deep && deep.selectors.from.attrs[0]?.op === '>=', 'interchange rows: the table has the row header-deep, Header[level>=4]');
  refuses('a row of `[level=5]` beside `[level>=4]`, deciding differently', [...rows, deciding('header-5-false', 'Header[level=5]', { name: 'level', op: '=', value: '5' })],
    PANDOC_CASES, ['header-deep', 'header-5-false']);
  refuses('a row of `[level>=6]` beside `[level>=4]`, deciding differently', [...rows, deciding('header-6-false', 'Header[level>=6]', { name: 'level', op: '>=', value: '6' })],
    PANDOC_CASES, ['header-deep', 'header-6-false']);
  // Selectors that exclude each other do not tie: the real table loads, with header-2 (`=2`), header-3
  // (`=3`) and header-deep (`>=4`) of one rank, each deciding differently from the others.
  const decisionOf = (r) => `${r.to} ${r.disposition}`;
  assert.ok(new Set([row('header-2'), row('header-3'), deep].map(decisionOf)).size === 3,
    'interchange rows: header-2, header-3 and header-deep decide three different things, so only their selectors keep them from tying');
  loadPandocRows(rows, PANDOC_CASES);

  // Two deciding rows with no case whose `from` each tests one class, a different one, do not tie at load
  // ("How rows combine on one node"); a node that carries both meets a tie at run time, which names both
  // rows, and its kind's main row maps it. Probed on Span, whose rows test no attribute (a class row on Div
  // would tie with div-refs, `Div[id=refs]`, at one rank: a class and an attribute never exclude each other).
  const classRow = (id, cls, to) => ({ id, from: `Span.${cls}`, to, disposition: 'maps',
    selectors: { from: { name: 'Span', classes: [cls], attrs: [] }, to: { name: to, classes: [], attrs: [] } } });
  const probeRows = [...rows, classRow('span-probe-a', 'probe-a', 'b'), classRow('span-probe-b', 'probe-b', 'i')];
  const withClasses = loadPandocRows(probeRows, PANDOC_CASES);
  const span = (...classes) => ({ t: 'Span', c: [['', classes, []], []] });
  const one = withClasses.take(span('probe-a'), null);
  assert.ok(one.deciding.id === 'span-probe-a' && !one.tie, 'interchange rows: a span of one class takes its class\'s row');
  const both = withClasses.take(span('probe-a', 'probe-b'), null);
  assert.deepEqual(both.tie?.map((r) => r.id).sort(), ['span-probe-a', 'span-probe-b'], 'interchange rows: a span of both classes meets a tie that names both rows');
  assert.equal(both.deciding.id, 'span', 'interchange rows: and its kind\'s main row maps it');
  // A class row beside an attribute row, one test each, not of the same class or attribute (the widened
  // rule, reply 29-7): no tie at load; a span carrying both meets a tie at run time, naming both.
  const attrRow = { id: 'span-probe-lang', from: 'Span[lang=probe]', to: 'u', disposition: 'maps',
    selectors: { from: { name: 'Span', classes: [], attrs: [{ name: 'lang', op: '=', value: 'probe' }] }, to: { name: 'u', classes: [], attrs: [] } } };
  const withAttr = loadPandocRows([...probeRows, attrRow], PANDOC_CASES);
  const marked = withAttr.take({ t: 'Span', c: [['', ['probe-a'], [['lang', 'probe']]], []] }, null);
  assert.deepEqual(marked.tie?.map((r) => r.id).sort(), ['span-probe-a', 'span-probe-lang'], 'interchange rows: a span of a class and an attribute, one row each, meets a tie that names both rows');
  const widened = orderProblems([['probe import', withAttr, loadPandocRows([...probeRows, attrRow].reverse(), PANDOC_CASES), [...probeRows, attrRow]]]);
  assert.deepEqual(widened.problems, [], `interchange rows: the order check holds a class row and an attribute row, both ways: ${widened.problems.join('; ')}`);
  // The order check holds the pair: listed either way, a node that meets both meets the same tie.
  const order = orderProblems([['probe import', withClasses, loadPandocRows([...probeRows].reverse(), PANDOC_CASES), probeRows]]);
  assert.deepEqual(order.problems, [], `interchange rows: the order check finds the pair of one class each told apart, both ways: ${order.problems.join('; ')}`);

  // Two `^=` tests of one attribute exclude each other when neither value starts with the other (reply 29-11):
  // computed from the two values. Where one starts with the other, the rows still tie.
  const prefixRow = (id, value, to) => ({ id, from: `Div[id^=${value}]`, to, disposition: 'maps',
    selectors: { from: { name: 'Div', classes: [], attrs: [{ name: 'id', op: '^=', value }] }, to: { name: to, classes: [], attrs: [] } } });
  loadPandocRows([...rows, prefixRow('div-probe-thm', 'thm-', 'blockquote'), prefixRow('div-probe-lem', 'lem-', 'dl')], PANDOC_CASES);
  refuses('two prefix tests of which one starts with the other', [...rows, prefixRow('div-probe-th', 'th', 'blockquote'), prefixRow('div-probe-thm', 'thm-', 'dl')],
    PANDOC_CASES, ['div-probe-th', 'div-probe-thm']);
  // A row's `word` only where its kind has no element (reply 29-11): refused on a row that maps to one.
  refuses('a word on a row that maps to an element', rows.map((r) => (r.id === 'header-2' ? { ...r, word: 'Heading' } : r)), PANDOC_CASES, ['header-2', 'word']);
  console.log('PASS: the importer lets through two prefix tests that cannot both hold, refuses two that can, and refuses a word on a row that maps to an element');

  // Cases decided together ("How rows combine on one node"): one decider, named by the ids of the rows it
  // decides between (its key in the cases: the ids, a space between them), is their only case. The loader
  // holds it to the table: it refuses, naming the decider, one that names a row the table does not have,
  // rows of two kinds, a row with no variant, a row with a case of its own, or fewer than two rows, and a
  // row that two deciders name; and a row with a variant that no case and no decider names.
  const DECIDER = 'header-nested header-appendix header-appendix-marked header-appendix-2 header-appendix-3 header-appendix-4 header-appendix-deep';
  assert.equal(typeof PANDOC_CASES[DECIDER], 'function', 'interchange rows: the importer decides header-nested and header-appendix together');
  assert.ok(!('header-nested' in PANDOC_CASES) && !('header-appendix' in PANDOC_CASES), 'interchange rows: and neither has a case of its own');
  const { [DECIDER]: decideHeadings, ...undecided } = PANDOC_CASES;
  const cased = (id, from, cls) => ({ id, from, variant: 'probe', to: 'hr', disposition: 'maps',
    selectors: { from: { name: from, classes: [cls], attrs: [] }, to: { name: 'hr', classes: [], attrs: [] } } });
  refuses('a decider that names a row the table does not have', rows, { ...undecided, [`${DECIDER} header-sideways`]: decideHeadings },
    [`${DECIDER} header-sideways`, 'header-sideways']);
  refuses('a decider that names rows of two kinds', [...rows, cased('div-probe', 'Div', 'probe')], { ...undecided, [`${DECIDER} div-probe`]: decideHeadings },
    [`${DECIDER} div-probe`, 'div-probe']);
  refuses('a decider that names a row with no variant', rows, { ...undecided, [`${DECIDER} header-2`]: decideHeadings },
    [`${DECIDER} header-2`, 'header-2']);
  refuses('a decider that names a row with a case of its own', rows, { ...PANDOC_CASES, 'header-appendix': () => true }, [DECIDER, 'header-appendix']);
  refuses('a decider of fewer than two rows', rows, { ...undecided, 'header-nested header-nested': decideHeadings, 'header-appendix': () => true },
    ['header-nested header-nested']);
  refuses('a row that two deciders name', [...rows, cased('header-probe', 'Header', 'probe')], { ...PANDOC_CASES, 'header-appendix header-probe': () => null },
    [DECIDER, 'header-appendix header-probe', 'header-appendix']);
  refuses('a row with a variant that no case and no decider names', rows, undecided, ['header-nested', 'nor a decider']);
  // A wrong answer is no row of the decider's: the node takes none of its rows, its kind's main row maps
  // it, and the rows taken name the decider and its answer, for the converter to report.
  const wrong = loadPandocRows(rows, { ...undecided, [DECIDER]: () => 'header-2' });
  const heading = { t: 'Header', c: [1, ['a', [], []], [{ t: 'Str', c: 'A' }]] };
  const misled = wrong.take(heading, { container: null, wrappers: 0, paragraph: null, afterAppendix: true });
  assert.ok(misled.deciding.id === 'header' && misled.undecided?.name === DECIDER && misled.undecided?.answer === 'header-2'
    && JSON.stringify(misled.undecided?.rows.map((r) => r.id)) === JSON.stringify(DECIDER.split(' ')),
  `interchange rows: a decider's wrong answer takes neither row, and names the decider, its answer and its rows: ${JSON.stringify({ deciding: misled.deciding?.id, undecided: misled.undecided && { ...misled.undecided, rows: misled.undecided.rows?.map((r) => r.id) } })}`);
  // The order check covers rows decided together: listed either way, one decider decides the same rows, and a
  // node that meets one of them takes the same rows. A load that does not decide them together is named.
  const forward = loadPandocRows(rows, PANDOC_CASES);
  const backward = loadPandocRows([...rows].reverse(), PANDOC_CASES);
  const together = orderProblems([['probe import', forward, backward, rows]]);
  assert.deepEqual(together.problems, [], `interchange rows: the order check holds the rows decided together, both ways: ${together.problems.join('; ')}`);
  // header-nested with header-appendix, with the heading marked as an appendix and with each of the four rows of the
  // headings under an appendix (which exclude each other by level); the marked heading with header-appendix and with
  // each of the four (it stands at any level); and the works a document holds with their markup
  // (meta-references-works, -markup).
  assert.ok(/, 12 decided together/.test(together.counts[0]), `interchange rows: the order check counts the twelve pairs decided together: ${together.counts[0]}`);
  const blind = orderProblems([['probe import', forward, { ...backward, decidedWith: () => null }, rows]]);
  assert.ok(blind.problems.some((m) => m.includes('header-nested') && m.includes('header-appendix') && m.includes('decided together')),
    `interchange rows: the order check names a pair decided together in one order and not the other: ${blind.problems.join('; ')}`);
  console.log('PASS: the importer refuses a decider that names a row of no table, rows of two kinds, a row with no variant or with a case of its own, fewer than two rows, or a row another decider names, and a row no case or decider names; a wrong answer takes neither row and names the decider; the order check holds rows decided together');

  // A row with a case is compared with its base, the row of its own `from` with no case where that row decides
  // (`math-display` for a display): a case that numbers a display adds to the display, and combines with
  // `math-display-alone`, which adds too.
  const probe = { id: 'math-probe-unnumbered', from: 'Math[type=DisplayMath]', variant: 'probe', to: 'display-math[numbered=false]', disposition: 'maps',
    selectors: { from: { name: 'Math', classes: [], attrs: [{ name: 'type', op: '=', value: 'DisplayMath' }] },
      to: { name: 'display-math', classes: [], attrs: [{ name: 'numbered', op: '=', value: 'false' }] } } };
  const withBase = loadPandocRows([...rows, probe], { ...PANDOC_CASES, 'math-probe-unnumbered': () => true });
  assert.ok(!withBase.decides(probe) && !withBase.decides(row('math-display-alone')), 'interchange rows: a display\'s cases add to the display (their base is math-display)');
  const display = { t: 'Math', c: [{ t: 'DisplayMath' }, 'a = b'] };
  const taken = withBase.take(display, { container: null, wrappers: 0, paragraph: [display] });
  assert.ok(taken.deciding.id === 'math-display' && ['math-display-alone', 'math-probe-unnumbered'].every((id) => taken.adding.some((r) => r.id === id)),
    `interchange rows: a display alone in its paragraph takes math-display and both cases: ${JSON.stringify({ deciding: taken.deciding.id, adding: taken.adding.map((r) => r.id) })}`);
  console.log('PASS: the importer loads two rows of one class each without a tie, and a block of both classes meets a tie naming both; a display\'s cases add to the display');
  console.log('PASS: the importer refuses a table of Pandoc\'s tree with a tie (of one rank, between cases, of dispositions, or of `>=` beside `=` at or above it and beside another `>=`), a missing case or a stray case, naming the rows; `>=4` excludes `=2` and `=3`');
}

/**
 * How rows combine on one node, run (notes/specs/interchange.md, "How rows combine on one node"): the
 * spec's worked example, `## Methods {.unnumbered key="value"}`, meets four rows and takes three; the
 * same heading inside a block quote becomes a paragraph, which takes no `numbered`.
 */
function checkCombination() {
  const message = (id) => INTERCHANGE.pandoc.import.find((r) => r.id === id).message;
  const heading = { t: 'Header', c: [2, ['methods', ['unnumbered'], [['key', 'value']]], [{ t: 'Str', c: 'Methods' }]] };
  const run = (blocks) => {
    const reports = [];
    const taken = [];
    const tree = convertPandoc({ meta: {}, blocks }, { onDropped: (m) => reports.push(m),
      onTaken: (node, t) => { if (node.t === 'Header') taken.push([t.deciding.id, ...(t.also ?? []).map((r) => r.id), ...t.adding.map((r) => r.id).sort()]); } });
    return { tree, reports, taken };
  };
  const flow = run([heading]);
  assert.deepEqual(flow.taken, [['header-2', 'header-attributes', 'header-unnumbered']],
    'interchange rows: the worked example takes header-2, header-unnumbered and header-attributes, and not header');
  const el = flow.tree.children[0];
  assert.ok(el.type === 'enscribeTag' && el.tagname === 'sub-section' && el.booleans.numbered === false && el.id === 'methods',
    `interchange rows: the worked example is a <sub-section numbered=false> with its id: ${JSON.stringify(el).slice(0, 200)}`);
  assert.deepEqual(flow.reports, [message('header-attributes')], 'interchange rows: the worked example reports its lost attribute once, and nothing else');
  const quoted = run([{ t: 'BlockQuote', c: [heading] }]);
  assert.deepEqual(quoted.taken, [['header-nested', 'header-attributes', 'header-unnumbered']],
    'interchange rows: inside a block quote, header-nested decides');
  const p = quoted.tree.children[0].children[0];
  // It keeps its id, so it is the `<p>` tag, a paragraph that can hold one; it takes no `numbered`.
  assert.ok(p.type === 'enscribeTag' && p.tagname === 'p' && p.id === 'methods' && p.booleans?.numbered === undefined,
    `interchange rows: a heading inside a block quote is a paragraph keeping its id, with no numbered: ${JSON.stringify(p).slice(0, 200)}`);
  assert.deepEqual(quoted.reports, [message('header-nested'), message('header-attributes')].sort((a, b) => quoted.reports.indexOf(a) - quoted.reports.indexOf(b)),
    'interchange rows: a heading inside a block quote reports header-nested and header-attributes, once each');
  console.log('PASS: how rows combine, run: the worked example takes three of the four rows it meets; inside a quotation, a paragraph');
}

/**
 * Which rows a node takes never depends on the order of the rows (notes/specs/interchange.md, "How rows
 * combine on one node"; #645). Every list of rows a converter loads (each table's import rows, and the
 * export rows of the table of Pandoc's tree) is loaded a second time with its rows in the reverse order;
 * for every two rows of one kind, a node that meets both takes the same rows from either load. And two
 * deciding rows of one rank whose selectors do not exclude each other agree (else the loader refuses them
 * as a tie), so a node that meets both takes both, or are two rows of one class each, so a node that
 * meets both meets a tie naming both. Two rows decided together are never met together: listed either way,
 * one decider decides both, and a node that meets one of them takes the same rows. A future row cannot
 * bring the order back in.
 */
export function orderProblems(lists) {
  const rank = (r) => (r.variant !== undefined ? 1000 : 0) + r.selectors.from.classes.length + r.selectors.from.attrs.length;
  const ids = ({ deciding, also, adding, tie }) => JSON.stringify([[deciding, ...(also ?? [])].filter(Boolean).map((r) => r.id).sort(), adding.map((r) => r.id).sort(), (tie ?? []).map((r) => r.id).sort()]);
  const problems = [];
  const counts = [];
  for (const [label, loaded, reversed, rows] of lists) {
    let pairs = 0;
    let decided = 0;
    const kinds = new Set(rows.map((r) => loaded.rowsOf(r.selectors.from.name)));
    for (const list of kinds) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const [a, b] = [list[i], list[j]];
          // Two rows whose selectors exclude each other are never met together.
          if (excludeEachOther(a.selectors.from, b.selectors.from)) continue;
          // Two rows decided together are never met together either: one decider names at most one of them
          // ("Cases decided together"). Listed either way, the same decider decides both, and a node that
          // meets one of them takes the same rows.
          const decider = loaded.decidedWith(a.id);
          if (decider !== null && decider === loaded.decidedWith(b.id)) {
            decided++;
            if (reversed.decidedWith(a.id) !== decider || reversed.decidedWith(b.id) !== decider) {
              problems.push(`${label}: ${a.id} and ${b.id} are decided together (${decider}) when the table lists its rows one way, and not the other`);
            }
            for (const r of [a, b]) {
              if (ids(loaded.choose([r])) !== ids(reversed.choose([r]))) problems.push(`${label}: a node that meets ${r.id}, decided together with another row, takes other rows when the table lists its rows the other way`);
            }
            continue;
          }
          pairs++;
          if (ids(loaded.choose([a, b])) !== ids(reversed.choose([a, b]))) {
            problems.push(`${label}: a node that meets ${a.id} and ${b.id} takes other rows when the table lists its rows the other way`);
          }
          if (loaded.decides(a) && loaded.decides(b) && rank(a) === rank(b) && !(isMainRow(a) && isMainRow(b))) {
            const taken = loaded.choose([a, b]);
            const both = JSON.stringify([a.id, b.id].sort());
            // Two rows of one class each, a different one, that disagree are told apart at run time: a node
            // that meets both meets a tie naming both ("A tie at run time"). Every other such pair agrees.
            if (taken.tie) {
              if (JSON.stringify(taken.tie.map((r) => r.id).sort()) !== both) problems.push(`${label}: a node that meets ${a.id} and ${b.id} meets a tie that does not name both`);
            } else if (JSON.stringify([taken.deciding, ...taken.also].map((r) => r.id).sort()) !== both) {
              problems.push(`${label}: ${a.id} and ${b.id} are of one rank and can be met together, so a node that meets both takes both`);
            }
          }
        }
      }
    }
    counts.push(`${pairs} in ${label}, ${decided} decided together`);
  }
  return { problems, counts };
}

function checkOrder() {
  // Every table that writes Pandoc's tree, its rows loaded backwards, each with the cases of its own rows.
  const backwards = loadExportTables(Object.fromEntries(Object.entries(INTERCHANGE)
    .map(([name, t]) => [name, { ...t, export: t.export && [...t.export].reverse() }])), EXPORT_CASES);
  const lists = [
    ...Object.entries(loadPandocTables(INTERCHANGE, IMPORTER_CASES)).map(([name, loaded]) => {
      const rows = INTERCHANGE[name].import;
      return [`${name} import`, loaded, loadPandocRows([...rows].reverse(), casesFor(rows)), rows];
    }),
    ...Object.entries(EXPORT_TABLES).map(([name, loaded]) => [`${name} export`, loaded, backwards[name], INTERCHANGE[name].export]),
  ];
  const { problems, counts } = orderProblems(lists);
  assert.deepEqual(problems, [], `interchange rows: which rows a node takes depends on the order of the rows: ${problems.slice(0, 3).join('; ')}`);
  console.log(`PASS: which rows a node takes never depends on their order, the tables loaded both ways (pairs of rows of one kind that a node can meet together: ${counts.join(', ')})`);
}

export function run_tests() {
  checkImporterLoad();
  checkCombination();
  checkOrder();
  // A table must exist to be read: deleting the JATS table fails here.
  assert.ok(INTERCHANGE.jats?.export?.length > 0 && INTERCHANGE.jats?.import?.length > 0,
    'interchange rows: the JATS table, with an export list and an import list, is not in @enscribejs/ehtml/interchange');

  // The temporary map shrinks on its own: an entry whose node the gate now rewrites fails.
  for (const gap of GATE_GAPS) {
    const types = new Set([...walkTree(liftToCanonicalMdast(gap.probe))].map((n) => n.type));
    assert.ok(types.has(gap.type),
      `interchange rows: the gate now rewrites a Markdown ${gap.type} node; delete its GATE_GAPS entry (${gap.issue})`);
  }

  const work = mkdtempSync(join(tmpdir(), 'enscribe-interchange-'));
  const records = [];
  const counts = [];
  const falseRows = [];
  const listProblems = [];
  try {
    for (const [format, table] of Object.entries(INTERCHANGE)) {
      // A table that extends Pandoc's, directly or through another, is run by the Pandoc importer, reading by that table.
      const conv = CONVERTERS[format] ?? ((table.chain ?? [format]).includes('pandoc') ? CONVERTERS.pandoc : undefined);
      assert.ok(conv, `interchange rows: the ${format} table has no converter in this guard, so nothing runs its rows`);

      // The bare frame, run once per frame: an example of nothing. For an export frame: its
      // source, its XML, and what an import of that XML gives back. For an import frame: its XML
      // and what its import gives. A frame with no output (the empty `whole` frame) gives nulls.
      const bares = new Map();
      const bare = (direction) => (row) => {
        const key = `${direction} ${row.inherited ?? format}.${row.frame}`;
        if (bares.has(key)) return bares.get(key);
        if (framed(table, direction, row, '') === '') {
          // A frame that is only its example: there is nothing to compare against.
          bares.set(key, { whole: true, src: null, xml: null, back: null });
          return bares.get(key);
        }
        const dir = join(work, format, 'frames', key.replace(/[ .]/g, '-'));
        mkdirSync(dir, { recursive: true });
        let result;
        if (conv.bare) {
          result = conv.bare(table, row, dir, direction);
        } else if (direction === 'export') {
          const probe = join(dir, 'probe.emd');
          writeFileSync(probe, framed(table, 'export', row, ''));
          const out = join(dir, `export.${conv.extension}`);
          const backPath = join(dir, 'back.emd');
          const ex = cli([conv.exportCommand, probe, '-o', out, '--quiet']);
          const im = ex.code === 0 ? cli([conv.importCommand, out, '--emd', '-o', backPath, '--quiet']) : { code: 1 };
          result = {
            src: source(probe),
            xml: ex.code === 0 ? parseXml(readFileSync(out, 'utf8')) : null,
            back: im.code === 0 && existsSync(backPath) ? source(backPath) : null,
          };
        } else {
          const probe = join(dir, `probe.${conv.extension}`);
          const text = framed(table, 'import', row, '');
          writeFileSync(probe, text);
          const backPath = join(dir, 'back.emd');
          const im = cli([conv.importCommand, probe, '--emd', '-o', backPath, '--quiet']);
          result = { xml: parseXml(text), src: im.code === 0 && existsSync(backPath) ? source(backPath) : null };
        }
        bares.set(key, result);
        return result;
      };

      if (format === 'pandoc') {
        const unread = checkExportAttributes(table);
        for (const line of unread) console.error(`  EXPORT ATTRIBUTES: ${line}`);
        assert.equal(unread.length, 0, `interchange rows: ${unread.length} attribute(s) of the vocabulary that no export row of Pandoc's tree says anything about`);
        console.log(`export attributes (pandoc): ${Object.keys(ATTRIBUTES_WITHOUT_ROW).length} on the list of attributes without a row, each with its reason`);
        checkOnePandocShown();
        const problems = checkPandocTrees(pandocTables());
        for (const line of problems) console.error(`  PANDOC TREES: ${line}`);
        assert.equal(problems.length, 0, `interchange rows: ${problems.length} problem(s) with the stored Pandoc trees, or the kinds of Pandoc's tree: remake the rows' trees with node packages/cli/test/make-pandoc-trees.mjs --rows (every stored tree, with no argument, where more than one Pandoc made them), or write the row`);
      }

      for (const f of FALSE_ROWS.filter((x) => x.format === format)) {
        const row0 = (table[f.direction] ?? []).find((r) => r.id === f.id);
        assert.ok(row0, `interchange rows: the false row ${f.label} names a row that is gone (${f.direction} ${f.id})`);
        const [table2, row2] = f.change(table, row0);
        const dir = join(work, format, 'false-rows', f.label);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'elephant.png'), PNG);
        let broken;
        countingPairs = false;
        try {
          broken = conv.checkRow(table2, conv, row2, dir, bare(f.direction), f.direction);
        } catch (e) { broken = { [f.check]: [] }; }
        countingPairs = true;
        falseRows.push({ f, caught: broken[f.check] ?? [] });
      }

      // A table's own rows: the rows a table inherits are run in the table they come from ("`extends`").
      for (const [direction, rows] of [['export', table.export ?? []], ['import', table.import ?? []]].map(([d, list]) => [d, list.filter((r) => !r.inherited)])) {
        for (const row of rows) {
          const dir = join(work, format, direction, row.id);
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, 'elephant.png'), PNG);
          let results;
          try {
            const broken = conv.checkRow(table, conv, row, dir, bare(direction), direction);
            // The `report` check is run only on a table whose converter prints from it.
            if (!conv.printsFromTable) delete broken.report;
            results = Object.fromEntries(Object.entries(broken).map(([check, list]) => [check, list.map((b) => `${check}: ${b}`)]));
          } catch (e) {
            results = { ...Object.fromEntries(CHECKS.map((c) => [c, []])), [THREW]: [`${THREW}: ${e?.message ?? e}`] };
          }
          records.push({ doc: `${format} ${direction} ${row.id}`, results });
        }
        if (rows.length) counts.push(`${rows.length} ${format} ${direction} rows`);
      }
      if (conv.importerLists) {
        const problems = checkImporterLists(format, table, conv.importerLists);
        listProblems.push(...problems.map((p) => `${format}: ${p}`));
        const total = new Set(Object.values(conv.importerLists).flatMap((set) => [...set])).size;
        console.log(`importer's lists (${format}): ${total} names; ${total - Object.keys(NAMES_WITHOUT_ROW[format] ?? {}).length} with an import row, ${Object.keys(NAMES_WITHOUT_ROW[format] ?? {}).length} on the list of names without one`);
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  // A false row is run without the registry, to show that its check catches it. Where that (row, check)
  // is itself a registered failure, the same falsehood written into the table would not be seen: the
  // pair is expected to fail (notes/specs/interchange.md, "What running does not check").
  for (const { f, caught } of falseRows) {
    const hidden = KNOWN_FAILURES[`${f.format} ${f.direction} ${f.id}`]?.[f.check] ? `; but ${f.id} [${f.check}] is a registered failure, so written into the table it would not be seen` : '';
    console.log(`  ${caught.length ? 'caught' : 'MISSED'} ${f.label}: ${f.format} ${f.direction} ${f.id}, ${f.what}${caught.length ? ` (${caught[0].slice(0, 110)})` : `: no failure in the ${f.check} check`}${hidden}`);
  }
  judgeRegistry(records, {
    classes: CLASSES,
    knownFailures: KNOWN_FAILURES,
    words: {
      registry: 'interchange-rows.known-failures.js',
      law: 'a row of the disposition tables',
      pair: '(row, check)',
      thrower: 'the guard of the disposition tables',
      summary: ({ checks, failing }) => `interchange rows: ${counts.join(', ')}; ${checks} checks, ${checks - failing} hold, ${failing} registered failures`,
      pass: 'PASS: every row of the disposition tables holds when run, or is a registered failure',
    },
  });
  assert.ok(listProblems.length === 0, `interchange rows: the importer's lists and the import rows disagree: ${listProblems.join('; ')}`);

  // A table's labels name Enscribe prefixes a <xref> knows ("`labels`", notes/specs/interchange.md): the
  // compiler does not read the engine, so the guard holds them. Shown failing on a false table first.
  assert.deepEqual(labelProblems({ format: 'probe', labels: { 'fig-': 'fig:', 'zz-': 'zz:' } }), ['probe: the label prefix "zz-" is renamed "zz:", which no <xref> knows'],
    'interchange rows: the check of labels catches a prefix no <xref> knows');
  const labelled = Object.values(INTERCHANGE).flatMap(labelProblems);
  assert.equal(labelled.length, 0, `interchange rows: ${labelled.join('; ')}`);
  console.log(`interchange rows: the labels of ${Object.values(INTERCHANGE).filter((t) => t.labels).length} table(s) name prefixes a <xref> knows`);
  const unheld = Object.entries(INTERCHANGE).flatMap(([format, t]) => Object.keys(t.choices ?? {}).filter((k) => !CHOICES_HELD.has(`${format} ${k}`)).map((k) => `${format} ${k}`));
  assert.ok(unheld.length === 0, `interchange rows: a declared choice reaches the choice check on no row, so nothing holds its default: ${unheld.join(', ')}`);
  const listedPairs = Object.values(WORD_RULE_LIST).reduce((n, checks) => n + Object.keys(checks).length, 0);
  console.log(`word rule: ${WORD_RULE_SEEN.size} (row, to or back) pairs; ${WORD_RULE_HELD.size} held by the rule, ${listedPairs} on its list (held by counting), ${WORD_RULE_FAILING.size} failing it (each a registered failure)`);
  assert.ok(NOTE_PROBLEMS.length === 0, `interchange rows: a round trip that maps leaves an attribute behind, unnamed: ${NOTE_PROBLEMS.join('; ')}`);
  assert.ok(WORD_LIST_PROBLEMS.length === 0, `interchange rows: the word rule's list is wrong: ${WORD_LIST_PROBLEMS.join('; ')}`);
  const stale = Object.entries(WORD_RULE_LIST).flatMap(([key, checks]) => Object.keys(checks).map((c) => `${key} ${c}`)).filter((k) => !WORD_RULE_SEEN.has(k));
  assert.ok(stale.length === 0, `interchange rows: a pair on the word rule's list is no longer one the guard holds to the rule; delete it from the list: ${stale.join('; ')}`);
  const missed = falseRows.filter((x) => x.caught.length === 0).map((x) => `${x.f.label} (${x.f.format} ${x.f.direction} ${x.f.id}: ${x.f.what})`);
  assert.ok(missed.length === 0, `interchange rows: a row changed to something false passes the guard: ${missed.join('; ')}`);
  console.log(`PASS: ${falseRows.length} rows changed to something false each fail the guard, naming the row`);
}
