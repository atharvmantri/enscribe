// The render's reading of a source, for the tests that look inside tags (#524): the parse, the always-render
// recovery and recursive content, as interpreter/index.js runs them (steps 0.5 and 1: the inner parser reads with no
// code by indentation, and each tree it parses is recovered), and nothing after. What it reads from a tag's words
// stands in the file (recursive-content-spec.md, "Where a node stands").
//
// Short-lived: the engine states these steps inside enscribeInterpreter, with no name of their own. When the reading
// is a named stage of the pipeline (the editor's marks are to be taken from it), the tests read with that stage and
// this file goes.

import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { VFile } from 'vfile';
import { languageParser, FLOW_TAGNAMES, INLINE_TAGNAMES } from '../src/interpreter/lib/content-model.js';
import remarkRecursiveContent from '../src/parser/recursive-content.js';
import { recoverUnclosed } from '../src/interpreter/plugins/recover-unclosed-tags.js';

const disableCodeIndented = function () {
  (this.data().micromarkExtensions ??= []).push({ disable: { null: ['codeIndented'] } });
};

/**
 * Read `source` as the render reads it, up to and with recursive content.
 *
 * @param {string} source
 * @param {(tree: object, text: string) => void} [watch] - given the document's tree once it is recovered, and each tree
 *   read from a tag's words once it is recovered, before it is placed and what it holds is read in turn; with the
 *   text it was read from (the document, or the words), whose frame its places are in
 * @returns {import('mdast').Root}
 */
export function readAsTheRender(source, watch = () => {}) {
  const outer = unified().use(remarkParse).use(languageParser());
  const inner = unified().use(remarkParse).use(languageParser()).use(disableCodeIndented);
  const tree = outer.parse(source);
  recoverUnclosed(tree, outer);
  watch(tree, source);
  // The words each tree is read from: the last text given to the inner parser before the recovery reads any again.
  let read = '';
  const watched = { parse: (text) => { read = text; return inner.parse(text); } };
  unified()
    .use(remarkRecursiveContent, {
      processor: watched, flowTagnames: FLOW_TAGNAMES, inlineTags: INLINE_TAGNAMES,
      recover: (parsed) => { const text = read; recoverUnclosed(parsed, inner); watch(parsed, text); },
    })
    .runSync(tree, new VFile({ value: source }));
  return tree;
}
