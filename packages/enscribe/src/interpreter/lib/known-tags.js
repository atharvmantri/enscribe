// Which tags Enscribe knows (#873; notes/specs/source-constructs.md, "The list the editor gets").
//
// A tag is known if the vocabulary has it, or if a step reads it before the vocabulary is asked: assembly puts the file
// an `<include>` names in its place. The vocabulary has no entry for it yet; the step names its own tag, and this asks
// it, so no list of tag names stands here. When the vocabulary has its entry, the step's name leaves this function, as
// the list step's did once `list.md` was written (#873).

import { VOCABULARY } from '@enscribejs/ehtml';
import { canonicalTagnameIn } from '../plugins/normalize-to-canonical.js';
import { INCLUDE_TAGNAME } from '../../master-document/assemble.js';

/** The tags a step reads before the vocabulary is asked, each named by its step. */
const READ_BEFORE_THE_VOCABULARY = new Set([INCLUDE_TAGNAME]);

/**
 * Whether Enscribe knows a tag, by the name the gate gives it in a document of this kind (canonicalTagnameIn, #875).
 *
 * @param {string} tagname - as written
 * @param {{ isBook: boolean }} [ctx] - the kind of document the tag stands in; with none, an article
 * @returns {boolean}
 */
export function isKnownTag(tagname, ctx) {
  const name = canonicalTagnameIn(tagname, ctx);
  return !!VOCABULARY[name] || READ_BEFORE_THE_VOCABULARY.has(name);
}
