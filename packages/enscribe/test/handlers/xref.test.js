import assert from 'node:assert/strict';
import { xrefMarkerHandler, xrefErrorHandler } from '../../src/interpreter/handlers/xref.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

// A marker as the resolver makes it (xref-resolution.js): its content is the words it prints, here the made text (#502).
function makeXrefMarker(targetId, text) {
  return {
    type: 'enscribeTag',
    tagname: '__xref-marker',
    id: null,
    classes: [],
    kwargs: { targetId, text },
    booleans: {},
    content: [{ type: 'text', value: text }],
    contentHandler: 'default',
    isOpaqueContent: false,
    positional: [],
  };
}

function makeXrefError(targetId) {
  return {
    type: 'enscribeTag',
    tagname: '__xref-error',
    id: null,
    classes: [],
    kwargs: { targetId },
    booleans: {},
    content: null,
    contentHandler: 'default',
    isOpaqueContent: false,
    positional: [],
  };
}

// The part of mdast-util-to-hast's state the handler uses: it converts the marker's content, here text alone.
const STATE = { one: (node) => (node.type === 'text' ? { type: 'text', value: node.value } : null) };

// ─── Tests ────────────────────────────────────────────────────────────────────

export function run() {

  // --- equation cross-reference renders as "equation N" with href ---
  {
    const node = makeXrefMarker('eqn:newton', 'equation 3');
    const el = xrefMarkerHandler(STATE, node);

    assert.equal(el.tagName, 'a');
    assert.equal(el.properties.href, '#eqn:newton');
    assert.ok(el.properties.className.includes('xref'), 'class is "xref"');
    assert.equal(el.children[0].value, 'equation 3', 'equation label is "equation N"');
    console.log('PASS: cross-reference handler: equation cross-reference renders "equation N" with href');
  }

  // --- figure cross-reference renders as "figure N" ---
  {
    const node = makeXrefMarker('fig:scatter', 'figure 1');
    const el = xrefMarkerHandler(STATE, node);

    assert.equal(el.tagName, 'a');
    assert.equal(el.children[0].value, 'figure 1', 'figure label is "figure N"');
    assert.equal(el.properties.href, '#fig:scatter');
    console.log('PASS: cross-reference handler: figure cross-reference renders "figure N"');
  }

  // --- note cross-reference renders as "note N" ---
  {
    const node = makeXrefMarker('note:galton', 'note 2');
    const el = xrefMarkerHandler(STATE, node);

    assert.equal(el.children[0].value, 'note 2', 'note label is "note N"');
    console.log('PASS: cross-reference handler: note cross-reference renders "note N"');
  }

  // --- config-overridden prefix: handler just uses the pre-computed text ---
  {
    // The text is pre-computed by xref-resolution with the config override applied.
    // The handler itself just renders whatever text it receives.
    const node = makeXrefMarker('eqn:newton', 'Eq. 1');
    const el = xrefMarkerHandler(STATE, node);

    assert.equal(el.children[0].value, 'Eq. 1', 'config-overridden prefix rendered verbatim');
    console.log('PASS: cross-reference handler: config-overridden prefix rendered verbatim');
  }

  // --- unnumbered labeled cross-reference uses label-tail text ---
  {
    // entry.number was null — xref-resolution computed label-tail as text.
    const node = makeXrefMarker('eqn:energy', 'energy');
    const el = xrefMarkerHandler(STATE, node);

    assert.equal(el.tagName, 'a');
    assert.equal(el.properties.href, '#eqn:energy');
    assert.equal(el.children[0].value, 'energy', 'unnumbered labeled cross-reference uses label-tail');
    console.log('PASS: cross-reference handler: unnumbered labeled cross-reference renders label-tail');
  }

  // --- error cross-reference renders as ??xref: id?? anchor ---
  {
    const node = makeXrefError('eqn:missing');
    const el = xrefErrorHandler(null, node);

    assert.equal(el.tagName, 'a', 'error is an anchor element');
    assert.ok(el.properties.className.includes('xref-error'), 'class is "xref-error"');
    assert.equal(el.properties.href, '#eqn:missing');
    assert.equal(el.children[0].value, '??xref: eqn:missing??');
    console.log('PASS: cross-reference handler: error cross-reference renders "??xref: id??" anchor');
  }

  // --- error cross-reference with no target id uses fallback ---
  {
    const node = makeXrefError('(none)');
    const el = xrefErrorHandler(null, node);

    assert.equal(el.tagName, 'a');
    assert.equal(el.children[0].value, '??xref: (none)??');
    console.log('PASS: cross-reference handler: no-target error renders with fallback id');
  }
}

