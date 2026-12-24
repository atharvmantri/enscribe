// The citation styles are citation-js's (#492). Ariel, 2026-12-23 (reply 16 to session 41): "Regarding citation styles,
// that should simply be a matter of tapping into the citation.js capability. Enscribe should not need to do anything
// there." So Enscribe keeps no list of styles of its own: whether a name is a style is asked of citation-js's register
// of CSL styles, the one place that knows. The pipeline's warned-default guard (plugins/library-load.js), the settings
// gear's picker (lib/config-options-doc.js) and the export's choice of style (cli pandoc-export.js) all ask here. A style
// the author gives as a CSL file is added to that register here (addStyleFile, #923).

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

// A style given as a CSL file (#923; interpreter.md §3.5, "The citation style, and a style given as a file"): the setting
// holds a name, or the path or web address of a CSL file. The library step reads the file with the one reader of named
// files and adds its words here.
const WEB_ADDRESS = /^[a-z][a-z0-9+.-]*:\/\//i;

/** Does the setting's value name a CSL file: a path that ends in `.csl`, or a web address? */
export const namesStyleFile = (value) => WEB_ADDRESS.test(String(value)) || /\.csl$/i.test(String(value));

// The names this module added for files' styles. They are not styles citation-js has of its own, so the list of those
// leaves them out.
const added = new Set();

/** A name for a file's words (FNV-1a, 32 bits): words that differ get names that differ. */
function nameOf(words) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) hash = Math.imul(hash ^ words.charCodeAt(i), 0x01000193) >>> 0;
  return `csl-file-${hash.toString(16).padStart(8, '0')}`;
}

/**
 * What keeps a file's words from being a style: null when they are one; `dependent` for a style that only names its
 * parent (`independent-parent`) and holds no citation; `not-a-style` when they hold no `<style>` of CSL's namespace, or
 * no `<citation>`.
 * @param {string} words
 */
export function styleFileProblem(words) {
  const text = String(words);
  const style = /<style\b[^>]*\bxmlns\s*=\s*["']http:\/\/purl\.org\/net\/xbiblio\/csl["']/.test(text);
  const citation = /<citation\b/.test(text);
  if (style && !citation && /\brel\s*=\s*["']independent-parent["']/.test(text)) return 'dependent';
  return style && citation ? null : 'not-a-style';
}

/**
 * Add a CSL file's words to citation-js's register, and give the name they stand under. The name is made from the
 * words, not the path: citation-js builds a style's engine once for each name and keeps it, so a path would keep an
 * edited file's first engine, and give one page of a website another page's file at the same path.
 * @param {string} words - a file's words that styleFileProblem accepts
 * @returns {string} the name; isCitationStyle holds it from then on
 */
export function addStyleFile(words) {
  const name = nameOf(String(words));
  if (!styles().has(name)) styles().add(name, String(words));
  added.add(name);
  return name;
}

/** The styles citation-js has of its own, by name, in its register's order: not the files a page added. */
export const citationStyles = () => styles().list().filter((name) => !added.has(name));
