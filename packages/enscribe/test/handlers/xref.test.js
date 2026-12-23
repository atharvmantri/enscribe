import assert from 'node:assert/strict';
import { xrefMarkerHandler, xrefErrorHandler } from '../../src/interpreter/handlers/xref.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeXrefMarker(targetId, text) {
  return {
    type: 'enscribeTag',
    tagname: '__xref-marker',
    id: null,
    classes: [],
    kwargs: { targetId, text },
    booleans: {},
    content: null,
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

// ─── Tests ────────────────────────────────────────────────────────────────────

export function run() {

  // --- equation ref renders as "equation N" with href ---
  {
    const node = makeXrefMarker('eqn:newton', 'equation 3');
    const el = xrefMarkerHandler(null, node);

    assert.equal(el.tagName, 'a');
    assert.equal(el.properties.href, '#eqn:newton');
    assert.ok(el.properties.className.includes('xref'), 'class is "xref"');
    assert.equal(el.children[0].value, 'equation 3', 'equation label is "equation N"');
    console.log('PASS: ref handler: equation ref renders "equation N" with href');
  }

  // --- figure ref renders as "figure N" ---
  {
    const node = makeXrefMarker('fig:scatter', 'figure 1');
    const el = xrefMarkerHandler(null, node);

    assert.equal(el.tagName, 'a');
    assert.equal(el.children[0].value, 'figure 1', 'figure label is "figure N"');
    assert.equal(el.properties.href, '#fig:scatter');
    console.log('PASS: ref handler: figure ref renders "figure N"');
  }

  // --- note ref renders as "note N" ---
  {
    const node = makeXrefMarker('note:galton', 'note 2');
    const el = xrefMarkerHandler(null, node);

    assert.equal(el.children[0].value, 'note 2', 'note label is "note N"');
    console.log('PASS: ref handler: note ref renders "note N"');
  }

  // --- config-overridden prefix: handler just uses the pre-computed text ---
  {
    // The text is pre-computed by xref-resolution with the config override applied.
    // The handler itself just renders whatever text it receives.
    const node = makeXrefMarker('eqn:newton', 'Eq. 1');
    const el = xrefMarkerHandler(null, node);

    assert.equal(el.children[0].value, 'Eq. 1', 'config-overridden prefix rendered verbatim');
    console.log('PASS: ref handler: config-overridden prefix rendered verbatim');
  }

  // --- unnumbered labeled ref uses label-tail text ---
  {
    // entry.number was null — xref-resolution computed label-tail as text.
    const node = makeXrefMarker('eqn:energy', 'energy');
    const el = xrefMarkerHandler(null, node);

    assert.equal(el.tagName, 'a');
    assert.equal(el.properties.href, '#eqn:energy');
    assert.equal(el.children[0].value, 'energy', 'unnumbered labeled ref uses label-tail');
    console.log('PASS: ref handler: unnumbered labeled ref renders label-tail');
  }

  // --- error ref renders as ??xref: id?? anchor ---
  {
    const node = makeXrefError('eqn:missing');
    const el = xrefErrorHandler(null, node);

    assert.equal(el.tagName, 'a', 'error is an anchor element');
    assert.ok(el.properties.className.includes('xref-error'), 'class is "xref-error"');
    assert.equal(el.properties.href, '#eqn:missing');
    assert.equal(el.children[0].value, '??xref: eqn:missing??');
    console.log('PASS: ref handler: error ref renders "??xref: id??" anchor');
  }

  // --- error ref with no target id uses fallback ---
  {
    const node = makeXrefError('(none)');
    const el = xrefErrorHandler(null, node);

    assert.equal(el.tagName, 'a');
    assert.equal(el.children[0].value, '??xref: (none)??');
    console.log('PASS: ref handler: no-target error renders with fallback id');
  }
}

