// The citation styles are citation-js's (#492). Ariel, 2026-12-23 (reply 16 to session 41): "Regarding citation styles,
// that should simply be a matter of tapping into the citation.js capability. Enscribe should not need to do anything
// there." So Enscribe keeps no list of styles of its own: whether a name is a style is asked of citation-js's register
// of CSL styles, the one place that knows. The pipeline's warned-default guard (plugins/library-load.js), the settings
// gear's picker (lib/config-options-doc.js) and the export's choice of style (cli pandoc-export.js) all ask here.

import { plugins } from './citation-js.js';

/** citation-js's register of CSL styles (plugin-csl's `styles`). */
const styles = () => plugins.config.get('@csl').styles;

/**
 * The style citation-js shows when no style is named, by its true name: every page with no style set shows it
 * (test/citation-style-names.test.js holds that it is what citation-js shows with none named).
 */
export const DEFAULT_CITATION_STYLE = 'apa';

/** Is this name a style citation-js has? */
export const isCitationStyle = (name) => styles().has(String(name));

/** The styles citation-js has, by name, in its register's order. */
export const citationStyles = () => styles().list();
