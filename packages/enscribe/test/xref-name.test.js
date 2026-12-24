// The name of a cross-reference (#355; notes/specs/ehtml-naming.md, "A cross-reference is `xref`").
//
// The tag is `<xref>`, and every name of Enscribe's own for it says `xref`: the vocabulary's entry and its HTML name,
// the tree's node, the page's link, element and attributes, the mark a missing target prints, the kind of message,
// and the setting `xref-prefix-<kind>`. The old name `ref` is no alias: `<ref @fig:cup>` gets what any unknown tag
// gets, and `ref-prefix-fig` what any unknown setting gets. This file writes the old name on purpose, to show that.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { VOCABULARY } from '@enscribejs/ehtml';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../src/interpreter/index.js';

const FIGURE = '<fig #fig:cup src=cup.png | A cup of tea.>\n\n';

function render(source) {
  const file = new VFile({ path: '/tea/cup.emd', value: source });
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(file));
  return { html, messages: file.messages.map((m) => `${m.source}:${m.ruleId} ${m.reason}`) };
}

// The page and the messages of a source that names `name`, with that name written as NAME: two sources that differ
// only in one name give the same result when the engine treats both names alike.
function asWritten(source, name) {
  const { html, messages } = render(source.replaceAll('NAME', name));
  // The name as a whole word: `href` and `xref` are not the name `ref`.
  const word = new RegExp(`(?<![A-Za-z-])${name.replace(/[-]/g, '\\-')}(?![A-Za-z])`, 'g');
  return { html: html.replace(word, 'NAME'), messages: messages.map((m) => m.replace(word, 'NAME')) };
}

function nodesNamed(tree, name, out = []) {
  if (tree?.tagname === name) out.push(tree);
  for (const child of tree?.children ?? []) nodesNamed(child, name, out);
  return out;
}

export function run() {
  // The vocabulary: one entry, xref, with its HTML name; no entry and no alias named ref.
  assert.ok(VOCABULARY.xref, 'the vocabulary has the entry xref');
  assert.equal(VOCABULARY.xref.html_name, 'emd-xref', 'the HTML an author writes is <emd-xref>');
  assert.equal(VOCABULARY.xref.html_output.element, 'xref', 'the page writes the entry\'s own element');
  assert.equal(VOCABULARY.ref, undefined, 'ref is no entry and no alias');
  console.log('PASS: xref-name — the vocabulary has the entry xref, written <emd-xref>, and nothing named ref');

  // The tree: the node of <xref @fig:cup> is named xref.
  const tree = liftToCanonicalMdast(`${FIGURE}See <xref @fig:cup>.`);
  const [node] = nodesNamed(tree, 'xref');
  assert.deepEqual(node?.atRefs, ['fig:cup'], 'the tree holds an xref node that points at fig:cup');
  console.log('PASS: xref-name — the tree names the node xref');

  // The page.
  const linked = render(`${FIGURE}See <xref @fig:cup>, <xref @fig:cup -link> and figure <xref @fig:cup format=number type=figure>.`).html;
  assert.ok(linked.includes('<a href="#fig:cup" class="xref">figure 1</a>'), 'a cross-reference is a link of the class xref');
  assert.ok(linked.includes('<xref>figure 1</xref>'), 'with -link it is the element xref');
  assert.ok(linked.includes('<a href="#fig:cup" class="xref" data-xref-type="figure" data-xref-format="number">1</a>'),
    'its attributes are data-xref-type and data-xref-format');
  const missing = render('See <xref @fig:none>.');
  assert.ok(missing.html.includes('<a href="#fig:none" class="xref-error">??xref: fig:none??</a>'), 'a missing target prints ??xref: fig:none??');
  assert.ok(missing.messages.some((m) => m.startsWith('xref:target-not-found ')), `its message is of the kind xref:target-not-found: ${missing.messages}`);
  const unnumbered = render('<display-math #eqn:aside -numbered>a = b</display-math>\n\nEquation <xref @eqn:aside format=number>.');
  assert.ok(unnumbered.messages.some((m) => m.startsWith('xref:no-number ') && m.includes('<xref @eqn:aside format=number>')),
    `a number asked of a target with none: the message quotes the tag as <xref …>: ${unnumbered.messages}`);
  console.log('PASS: xref-name — the page writes class xref and xref-error, the element xref, data-xref-*, ??xref:, and messages of the kinds xref:*');

  // The setting: xref-prefix-<kind> sets the word.
  assert.ok(render(`<config xref-prefix-fig="Fig." />\n\n${FIGURE}See <xref @fig:cup>.`).html.includes('class="xref">Fig. 1</a>'),
    'xref-prefix-fig sets the word a reference to a figure prints');
  console.log('PASS: xref-name — <config xref-prefix-fig="Fig."> sets the word');

  // The old names get what any unknown name gets.
  const oldTag = `${FIGURE}See <NAME @fig:cup>.`;
  assert.deepEqual(asWritten(oldTag, 'ref'), asWritten(oldTag, 'zzref'), '<ref @fig:cup> gets what the unknown tag <zzref @fig:cup> gets');
  const oldSetting = `<config NAME-fig="Fig." />\n\n${FIGURE}See <xref @fig:cup>.`;
  assert.deepEqual(asWritten(oldSetting, 'ref-prefix'), asWritten(oldSetting, 'zzref-prefix'),
    'ref-prefix-fig gets what the unknown setting zzref-prefix-fig gets');
  console.log('PASS: xref-name — <ref> and ref-prefix-fig get what any unknown tag and setting get');
}
