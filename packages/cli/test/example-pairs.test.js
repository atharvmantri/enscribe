// The docs check of example pairs (#808; notes/specs/documentation.md, "Preserved hand-authored
// chapters"). A docs page shows an example twice: its source in a code block labelled `#code:<name>`,
// then what it makes, in a box labelled `#mp:<name>`. In a hand-written chapter both are typed by
// hand, so they can drift apart. The check finds each pair by its name and fails when the two texts
// differ, naming the page and the name. A box that shows something other than its source (a
// multi-file example drawn as the one file it stands for) has a name of its own, so the check needs
// no list of exceptions.
//
// The check reads a page with the engine's own parser, so every spelling of a code block counts:
// `<code-block>`, the code sign (<``` … ```>) and the `<code>` block the generator writes.
//
// Every page below was written for this test.

import assert from 'node:assert/strict';
import { unlikePairs } from '../../../docs-gen/check-example-pairs.mjs';

const PAGE = 'authoring_guide/sample.emd';

export function run_tests() {
  // A pair that differs fails, naming the page and the name.
  {
    const page = [
      '<code-block #code:tb-file>',
      '<table csv src=yields.csv caption="Yield by crop" />',
      '</code-block>',
      '',
      '<minipage #mp:tb-file -numbered>',
      '<table csv src=yields.csv caption="Yield per crop" />',
      '</minipage>',
      '',
    ].join('\n');
    const found = unlikePairs(PAGE, page);
    assert.equal(found.length, 1, 'one pair differs');
    assert.match(found[0], /authoring_guide\/sample\.emd/, 'the message names the page');
    assert.match(found[0], /tb-file/, 'the message names the example');
    console.log('PASS: example pairs — a source block and its box that differ fail, naming the page and the example');
  }

  // Pairs that are alike pass, in each spelling of a code block, the leading and closing line breaks aside.
  {
    const page = [
      '<code-block #code:one>',
      'Some <b | bold> words.',
      '</code-block>',
      '',
      '<minipage #mp:one -numbered>',
      'Some <b | bold> words.',
      '</minipage>',
      '',
      '<``` #code:two |',
      'A paragraph.',
      '',
      'Another, after a blank line.',
      '```>',
      '',
      '<minipage #mp:two -numbered>',
      'A paragraph.',
      '',
      'Another, after a blank line.',
      '</minipage>',
      '',
      '<code #code:three>',
      '<fig #fig:pot src=pot.png | A pot.>',
      '</code>',
      '',
      '<minipage #mp:three -numbered>',
      '<fig #fig:pot src=pot.png | A pot.>',
      '</minipage>',
      '',
    ].join('\n');
    assert.deepEqual(unlikePairs(PAGE, page), [], 'three alike pairs, three spellings');
    console.log('PASS: example pairs — alike pairs pass, written as <code-block>, as the code sign and as <code>');
  }

  // A source block with no box, and a box with no source block of its name, are not pairs.
  {
    const page = [
      '<``` #code:only-source |',
      '<include src=methods.emd />',
      '```>',
      '',
      '<code-block #code:model>',
      '<section src=one.emd | One>',
      '</code-block>',
      '',
      '<minipage #mp:model-as-one-file -numbered>',
      '<section | One>',
      'The text of one.emd, typed here.',
      '</minipage>',
      '',
    ].join('\n');
    assert.deepEqual(unlikePairs(PAGE, page), [], 'no pair, nothing to compare');
    console.log('PASS: example pairs — a box that shows something else has a name of its own and is no pair');
  }

  // A box inside a box is part of the outer example, not a pair of the page.
  {
    const page = [
      '<code-block #code:outer>',
      '<minipage #mp:inner | Inside.>',
      '</code-block>',
      '',
      '<minipage #mp:outer -numbered>',
      '<minipage #mp:inner | Inside.>',
      '</minipage>',
      '',
    ].join('\n');
    assert.deepEqual(unlikePairs(PAGE, page), [], 'the inner box is the example\'s text');
    console.log('PASS: example pairs — a box inside an example belongs to the example');
  }
}
