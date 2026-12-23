// Enscribe's citation-js, in part (interpreter.md §3.5, "Which citation-js"; principles.md, "What Enscribe takes,
// it takes in part"; #738).
//
// Its core and the three plugins Enscribe reads and writes with: BibTeX (a library's text, and the BibLaTeX the
// LaTeX export writes), RIS (a library forced by its format word), and CSL (the styles that format citations and the
// list of references). CSL-JSON is the core's own. Its readers of DOIs and Wikidata ids are not loaded: they fetch
// from the web, and with them came the old fetching program that made Node 22 before 22.14 print two warning lines
// after every command. Every part of Enscribe that asks citation-js imports it from here, so the plugins are
// registered once, before any use.

import { Cite, plugins } from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import '@citation-js/plugin-ris';
import '@citation-js/plugin-csl';

export { Cite, plugins };
