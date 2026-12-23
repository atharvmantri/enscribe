import assert from 'node:assert/strict';
import { enscribeXrefResolution } from '../../src/interpreter/plugins/xref-resolution.js';
import { ensureRegistry } from '../../src/core/registry.js';
import { makeTag } from '../../src/core/tag.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeXref(atRef = null, targetKwarg = null) {
  return {
    type: 'enscribeTag',
    tagname: 'xref',
    id: null,
    atRefs: atRef ? [atRef] : [],
    classes: [],
    kwargs: targetKwarg ? { target: targetKwarg } : {},
    booleans: {},
    content: null,
    contentHandler: 'default',
    isOpaqueContent: false,
    positional: [],
  };
}

function para(...children) {
  return { type: 'paragraph', children };
}

function makeArticleTree(...bodyChildren) {
  const body = makeTag('article-body', bodyChildren);
  const front = makeTag('article-front', []);
  const article = makeTag('article', [front, body]);
  return { type: 'root', children: [article] };
}

function getBodyChildren(tree) {
  return tree.children[0].content[1].content; // article > article-body.content
}

// ─── Tests ────────────────────────────────────────────────────────────────────

export function run() {

  // --- resolved numbered cross-reference produces __xref-marker with computed text ---
  {
    const file = { data: {} };
    const registry = ensureRegistry(file);
    registry.assign('equation', 'eqn:newton', { numbered: true, data: {} });
    registry.numberRegistry();

    const xref = makeXref('eqn:newton');
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const body = getBodyChildren(tree);
    const paraNode = body[0];
    assert.equal(paraNode.children.length, 1);
    const marker = paraNode.children[0];
    assert.equal(marker.tagname, '__xref-marker', 'cross-reference replaced by __xref-marker');
    assert.equal(marker.kwargs.targetId, 'eqn:newton');
    assert.equal(marker.kwargs.text, 'equation 1', 'text is "equation N" from prefix dict');
    console.log('PASS: xref-resolution: resolved numbered cross-reference → __xref-marker with "equation N"');
  }

  // --- #374: a numbered remark / proof cross-reference shows the labelled word, not a bare number ---
  {
    const file = { data: {} };
    const registry = ensureRegistry(file);
    // remark/proof share the theorem-family counter; the abbreviated id prefixes are rem:/prf:.
    registry.assign('remark', 'rem:obs', { numbered: true, data: {} });
    registry.assign('proof', 'prf:main', { numbered: true, data: {} });
    registry.numberRegistry();

    const tree = makeArticleTree(para(makeXref('rem:obs')), para(makeXref('prf:main')));
    enscribeXrefResolution()(tree, file);

    const [remMarker, prfMarker] = getBodyChildren(tree).map((p) => p.children[0]);
    // The bug was a BARE NUMBER (no word); the fix is the labelled word from the prefix dict. Assert the
    // word + a number (not a specific counter value — the theorem-family numbering is numbering.js's job).
    assert.match(remMarker.kwargs.text, /^remark \d+$/, '#374: <xref @rem:…> shows "remark N", not a bare number');
    assert.match(prfMarker.kwargs.text, /^proof \d+$/, '#374: <xref @prf:…> shows "proof N", not a bare number');
    console.log('PASS: #374 xref-resolution: numbered remark/proof cross-references show "remark N" / "proof N"');
  }

  // --- unnumbered labeled cross-reference produces __xref-marker with label-tail text ---
  {
    const file = { data: {} };
    const registry = ensureRegistry(file);
    registry.assign('equation', 'eqn:energy', { numbered: false, data: {} });
    registry.numberRegistry();

    const xref = makeXref('eqn:energy');
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const marker = getBodyChildren(tree)[0].children[0];
    assert.equal(marker.tagname, '__xref-marker');
    assert.equal(marker.kwargs.targetId, 'eqn:energy');
    assert.equal(marker.kwargs.text, 'energy', 'unnumbered label uses label-tail');
    console.log('PASS: xref-resolution: unnumbered labeled cross-reference → label-tail text');
  }

  // --- config prefix override changes the word ---
  {
    const file = { data: {} };
    const registry = ensureRegistry(file);
    registry.assign('equation', 'eqn:newton', { numbered: true, data: {} });
    // Simulate config override: xref-prefix-eqn="Eq."
    file.data.enscribeConfig = new Map([['xref-prefix-eqn', 'Eq.']]);
    registry.numberRegistry();

    const xref = makeXref('eqn:newton');
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const marker = getBodyChildren(tree)[0].children[0];
    assert.equal(marker.kwargs.text, 'Eq. 1', 'config override applied');
    console.log('PASS: xref-resolution: config xref-prefix-eqn overrides default word');
  }

  // --- unresolved cross-reference becomes __xref-error and emits a warning ---
  {
    const messages = [];
    const file = { data: {}, message: (msg) => messages.push(msg) };
    const xref = makeXref('eqn:missing');
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const paraNode = getBodyChildren(tree)[0];
    const errorNode = paraNode.children[0];
    assert.equal(errorNode.tagname, '__xref-error', 'unresolved cross-reference → __xref-error');
    assert.equal(errorNode.kwargs.targetId, 'eqn:missing');
    assert.ok(messages.length > 0, 'file.message called for unresolved cross-reference');
    console.log('PASS: xref-resolution: unresolved cross-reference → __xref-error + warning');
  }

  // --- cross-reference with no target id becomes __xref-error ---
  {
    const file = { data: {} };
    const xref = makeXref(null, null);  // id=null, no target kwarg
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const paraNode = getBodyChildren(tree)[0];
    const errorNode = paraNode.children[0];
    assert.equal(errorNode.tagname, '__xref-error');
    assert.equal(errorNode.kwargs.targetId, '(none)');
    console.log('PASS: xref-resolution: cross-reference with no target id → __xref-error');
  }

  // --- legacy kwarg form <xref target=eqn:newton> also resolves ---
  {
    const file = { data: {} };
    const registry = ensureRegistry(file);
    registry.assign('equation', 'eqn:newton', { numbered: true, data: {} });
    registry.numberRegistry();

    const xref = makeXref(null, 'eqn:newton');  // id=null, target kwarg set
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const paraNode = getBodyChildren(tree)[0];
    const marker = paraNode.children[0];
    assert.equal(marker.tagname, '__xref-marker');
    assert.equal(marker.kwargs.targetId, 'eqn:newton');
    assert.equal(marker.kwargs.text, 'equation 1');
    console.log('PASS: xref-resolution: legacy target kwarg form resolves');
  }

  // --- cross-reference inside a section content is found ---
  {
    const file = { data: {} };
    const registry = ensureRegistry(file);
    registry.assign('figure', 'fig:scatter', { numbered: true, data: {} });
    registry.numberRegistry();

    const xref = makeXref('fig:scatter');
    const section = makeTag('section', [para(xref)]);
    const tree = makeArticleTree(section);
    enscribeXrefResolution()(tree, file);

    // Find the marker deep inside the section
    const sectionNode = tree.children[0].content[1].content[0];
    const innerPara = sectionNode.content[0];
    const marker = innerPara.children[0];
    assert.equal(marker.tagname, '__xref-marker');
    assert.equal(marker.kwargs.text, 'figure 1');
    console.log('PASS: xref-resolution: cross-reference inside section is found and replaced');
  }

  // --- cross-references to non-colon ids always fail (not in label index) ---
  {
    const file = { data: {} };
    // auto-generated id has no colon — NOT in label index
    const registry = ensureRegistry(file);
    registry.assign('equation', null, { numbered: true, data: {} });
    registry.numberRegistry();

    const xref = makeXref('equation-1');
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const paraNode = getBodyChildren(tree)[0];
    const errorNode = paraNode.children[0];
    assert.equal(errorNode.tagname, '__xref-error', 'non-colon id not referenceable');
    console.log('PASS: xref-resolution: non-colon id not in label index → __xref-error');
  }

  // --- node.atRefs[0] takes priority over node.kwargs.target ---
  {
    const file = { data: {} };
    const registry = ensureRegistry(file);
    registry.assign('equation', 'eqn:primary', { numbered: true, data: {} });
    registry.assign('equation', 'eqn:secondary', { numbered: true, data: {} });
    registry.numberRegistry();

    // Both atRefs and target kwarg set — atRefs wins
    const xref = {
      ...makeXref('eqn:primary'),
      kwargs: { target: 'eqn:secondary' },
    };
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const paraNode = getBodyChildren(tree)[0];
    const marker = paraNode.children[0];
    assert.equal(marker.kwargs.targetId, 'eqn:primary', 'node.atRefs[0] takes priority');
    console.log('PASS: xref-resolution: node.atRefs[0] takes priority over kwargs.target');
  }

  // --- unregistered prefix renders just the number ---
  {
    const file = { data: {} };
    const registry = ensureRegistry(file);
    registry.assign('custom', 'custom:thing', { numbered: true, data: {} });
    registry.numberRegistry();

    const xref = makeXref('custom:thing');
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const marker = getBodyChildren(tree)[0].children[0];
    assert.equal(marker.tagname, '__xref-marker');
    assert.equal(marker.kwargs.text, '1', 'unregistered prefix → just the number');
    console.log('PASS: xref-resolution: unregistered prefix renders just the number');
  }

  // ─── G4 PG-6: code-block cross-reference ─────────────────────────────────

  // --- <xref @code:snippet> resolves to label-tail display text ---
  {
    const file = { data: {} };
    const registry = ensureRegistry(file);
    registry.assign('code', 'code:snippet', { numbered: false, data: {} });
    registry.numberRegistry();

    const xref = makeXref('code:snippet');
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const marker = getBodyChildren(tree)[0].children[0];
    assert.equal(marker.tagname, '__xref-marker', 'code cross-reference replaced by __xref-marker');
    assert.equal(marker.kwargs.targetId, 'code:snippet');
    // Unnumbered (numbered: false) → display text is the label-tail.
    assert.equal(marker.kwargs.text, 'snippet', 'unnumbered code cross-reference displays label-tail');
    console.log('PASS: xref-resolution: <xref @code:snippet> → label-tail "snippet" (PG-6)');
  }

  // --- <xref @code:missing> still produces __xref-error ---
  {
    const file = { data: {} };
    ensureRegistry(file);  // empty registry

    const xref = makeXref('code:missing');
    const tree = makeArticleTree(para(xref));
    enscribeXrefResolution()(tree, file);

    const marker = getBodyChildren(tree)[0].children[0];
    assert.equal(marker.tagname, '__xref-error', 'unresolved code cross-reference → __xref-error');
    assert.equal(marker.kwargs.targetId, 'code:missing');
    console.log('PASS: xref-resolution: <xref @code:missing> → __xref-error (PG-6)');
  }
}

