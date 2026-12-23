// Enscribe's citation-js, in part (interpreter.md §3.5, "Which citation-js"; principles.md, "A command prints only
// Enscribe's lines"; #738).
//
// Its core and the four plugins Enscribe reads and writes with: BibTeX (a library's text, and the BibLaTeX the LaTeX
// export writes), RIS, BibJSON, and CSL (the styles that format citations and the list of references). CSL-JSON is
// the core's own. Its readers of DOIs and Wikidata ids are not loaded: they fetch from the web, and nothing is fetched
// while a page is made (reply 36 to session 39). (Node's two warning lines about `punycode`, #738, came from the old
// fetching program of the 0.7 core, which 0.9 no longer has.) Every module of Enscribe that asks citation-js imports it
// from here, so the plugins are registered once, before any use; a test holds that no other module names it.

import { Cite, plugins } from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import '@citation-js/plugin-ris';
import '@citation-js/plugin-bibjson';
import '@citation-js/plugin-csl';

export { Cite, plugins };
