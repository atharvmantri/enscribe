// Which tags Enscribe knows (#873; notes/specs/source-constructs.md, "The list the editor gets").
//
// A tag is known if the vocabulary has it, or if a step reads it before the vocabulary is asked: the list step turns
// `<list>` into Markdown's list, and assembly puts the file an `<include>` names in its place. The vocabulary has no
// entry for either yet (#873); each step names its own tag, and this asks them, so no list of tag names stands here.
// When the vocabulary has entries for them, the steps' names leave this function.

import { VOCABULARY } from '@enscribejs/ehtml';
import { canonicalTagname } from '../plugins/normalize-to-canonical.js';
import { LIST_TAGNAME } from '../plugins/list-structuring.js';
import { INCLUDE_TAGNAME } from '../../master-document/assemble.js';

/** The tags a step reads before the vocabulary is asked, each named by its step. */
const READ_BEFORE_THE_VOCABULARY = new Set([LIST_TAGNAME, INCLUDE_TAGNAME]);

/**
 * Whether Enscribe knows a tag, by the name the gate gives it.
 *
 * @param {string} tagname - as written
 * @returns {boolean}
 */
export function isKnownTag(tagname) {
  const name = canonicalTagname(tagname);
  return !!VOCABULARY[name] || READ_BEFORE_THE_VOCABULARY.has(name);
}
