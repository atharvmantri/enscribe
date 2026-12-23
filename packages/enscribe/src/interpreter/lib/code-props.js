// Shared `<code>`-element building for the three code handlers (#170):
// code.js, inline-code.js, code-block.js. They differ only in their wrapper
// element; where each finds its language the vocabulary says (the argument it
// marks `role: language`, read by languageOf), so the `<code>` element itself,
// its properties and its text, is built here once (codeElementOf).

import { languageOf } from '../plugins/normalize-to-canonical.js';
import { ENSCRIBE_LANGUAGE, isEnscribeLanguage } from '../../core/dsl-registry.js';
import { sourceSpans } from './source-spans.js';

/**
 * A `<code>` element's properties and children: its language's class, the author's classes and id, and its text.
 * Where its language is Enscribe (`enscribe`, or `emd`, which means the same), the class is `language-enscribe` and
 * the text is written in the spans of its parts, as the editor colours it (#17; source-constructs.md, "Enscribe's
 * source on a page"). Any other language, or none: the text as it is.
 *
 * @param {object} node - a code-block, code or inline-code enscribeTag, as the gate leaves it
 * @returns {{ properties: {className?: string[], id?: string}, children: Array<import('hast').ElementContent> }}
 */
export function codeElementOf(node) {
  const text = typeof node.content === 'string' ? node.content : '';
  const language = languageOf(node);
  if (isEnscribeLanguage(language)) return { properties: buildCodeProperties(node, ENSCRIBE_LANGUAGE), children: sourceSpans(text) };
  return { properties: buildCodeProperties(node, language), children: [{ type: 'text', value: text }] };
}

/**
 * Build the hast `properties` for a `<code>` element: the language class
 * (`language-<lang>`) first, then any author / sigil classes, plus `id`.
 *
 * @param {object} node - the enscribeTag node (read for `classes` and `id`)
 * @param {string|null} language - the resolved language, or null
 * @returns {{className?: string[], id?: string}}
 */
export function buildCodeProperties(node, language) {
  const classes = [];
  if (language) classes.push(`language-${language}`);
  if (node.classes?.length) classes.push(...node.classes);

  const properties = {};
  if (classes.length > 0) properties.className = classes;
  if (node.id) properties.id = node.id;
  return properties;
}
