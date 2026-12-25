// The citation styles are citation-js's (#492). Ariel, 2026-12-23 (reply 16 to session 41): "Regarding citation styles,
// that should simply be a matter of tapping into the citation.js capability. Enscribe should not need to do anything
// there." So Enscribe keeps no list of styles of its own: whether a name is a style is asked of citation-js's register
// of CSL styles, the one place that knows. The pipeline's warned-default guard (plugins/library-load.js), the settings
// gear's picker (lib/config-options-doc.js) and the export's choice of style (cli pandoc-export.js) all ask here. A style
// the author gives as a CSL file is added to that register here (addStyleFile, #923).

import { plugins } from './citation-js.js';
import { URL_SCHEME } from './named-files.js';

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
// files and adds its words here; citeproc, the one reader of CSL, says whether it can use them.

/** Does the setting's value name a CSL file: a path that ends in `.csl`, or a web address? */
export const namesStyleFile = (value) => URL_SCHEME.test(String(value)) || /\.csl$/i.test(String(value));

// The names this module added for files' styles. They are not styles citation-js has of its own, so the list of those
// leaves them out.
const added = new Set();

/** A name for a file's words (FNV-1a, 32 bits). Two files' words can meet in one; addStyleFile makes it longer then. */
function nameOf(words) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) hash = Math.imul(hash ^ words.charCodeAt(i), 0x01000193) >>> 0;
  return `csl-file-${hash.toString(16).padStart(8, '0')}`;
}

// The made-up work citeproc formats once with a file's words, to say whether it can use them.
const MADE_UP = { id: 'enscribe-style-probe', type: 'book', title: 'Title', author: [{ family: 'Author', given: 'Ann' }], issued: { 'date-parts': [[2000]] } };
const NO_WORDS = /\[NO_PRINTED_FORM\]|\[CSL STYLE ERROR/;

/** What citeproc says of a style in the register: null when it formats a citation and a list of the made-up work. */
function refusedBy(name) {
  try {
    const engine = plugins.config.get('@csl').engine([MADE_UP], name, 'en-US', 'html');
    const [[, , citation]] = engine.rebuildProcessorState([{ citationID: 'probe', citationItems: [{ id: MADE_UP.id }], properties: { noteIndex: 0 } }], 'html', []);
    engine.updateItems([MADE_UP.id]);
    const list = engine.makeBibliography();
    if (list === false) return 'no-list';
    return NO_WORDS.test(citation) || NO_WORDS.test(list[1].join('')) ? 'prints-nothing' : null;
  } catch {
    return 'unusable';
  }
}

// Whether each style prints the authors alone, by the style's name: asked once for each style (#863).
const authorsAlone = new Map();

/**
 * Whether a style prints the authors alone, the narrative form's author part (`author-only`; interpreter.md, "The
 * narrative form's authors in a style with none"). citeproc formats the made-up work's authors once with the style, and
 * the style prints them when its words hold the made-up author's name. A numbered style prints no names in a citation:
 * citeproc writes `[NO_PRINTED_FORM]` in their place. A style whose citations are labels prints its label ("Aut00").
 */
export function printsAuthorsAlone(name) {
  if (!authorsAlone.has(name)) {
    let prints = false;
    try {
      const engine = plugins.config.get('@csl').engine([MADE_UP], name, 'en-US', 'html');
      const [[, , words]] = engine.rebuildProcessorState([{ citationID: 'probe-authors', citationItems: [{ id: MADE_UP.id, 'author-only': true }], properties: { noteIndex: 0 } }], 'html', []);
      prints = words.includes(MADE_UP.author[0].family) && !NO_WORDS.test(words);
    } catch {
      prints = false;
    }
    authorsAlone.set(name, prints);
  }
  return authorsAlone.get(name);
}

/** The forms a CSL style says it has: its category's `citation-format`. */
export const CITATION_FORMATS = ['author-date', 'author', 'numeric', 'label', 'note'];

/**
 * A style's form, as citeproc read it from the style's category (`<category citation-format="numeric"/>`): one of
 * CITATION_FORMATS, or null when the style names none. citeproc's own reading of the style (`cslXml`) is asked, so
 * Enscribe reads the words no second time.
 */
function formOf(name) {
  const xml = plugins.config.get('@csl').engine([], name, 'en-US', 'html').cslXml;
  for (const node of xml.getNodesByName(xml.dataObj, 'category')) {
    const form = xml.getAttributeValue(node, 'citation-format');
    if (CITATION_FORMATS.includes(form)) return form;
  }
  return null;
}

/**
 * Add a CSL file's words to citation-js's register, under a name made from them. The name is made from the words, not
 * the path: citation-js builds a style's engine once for each name and keeps it, so a path would keep an edited file's
 * first engine, and give one page of a website another page's file at the same path. citeproc is asked once whether it
 * can use the words; a style it refuses is taken out of the register again.
 * @param {string} words - a file's words
 * @returns {{ name: string, form: string|null } | { problem: 'dependent'|'unusable'|'no-list'|'prints-nothing' }} the
 *   name, which isCitationStyle holds from then on, and the style's form (formOf); or why citeproc cannot use the words
 */
export function addStyleFile(words) {
  const text = String(words);
  // A dependent style only names its parent: said as such, so its warning can ask for the parent's file.
  if (!/<citation\b/.test(text) && /\brel\s*=\s*["']independent-parent["']/.test(text)) return { problem: 'dependent' };
  let name = nameOf(text);
  for (let n = 2; styles().has(name) && styles().get(name) !== text; n++) name = `${nameOf(text)}-${n}`;
  if (!styles().has(name)) {
    styles().add(name, text);
    const problem = refusedBy(name);
    if (problem) { styles().remove(name); return { problem }; }
  }
  added.add(name);
  return { name, form: formOf(name) };
}

/** The styles citation-js has of its own, by name, in its register's order: not the files a page added. */
export const citationStyles = () => styles().list().filter((name) => !added.has(name));
