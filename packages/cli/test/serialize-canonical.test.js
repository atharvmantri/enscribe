// Unit bindings for the canonical serializer (#477).
//
// The register round-trip guard (register-roundtrip.test.js) states the law over whole
// documents. The tests here bind single mechanisms of the serializer to their one source,
// so that source cannot grow without the serializer following.
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { defaultEnscribeTagAttrs } from '@enscribejs/enscribe/interpreter/lib/default-tag-attrs';
import { TAGNAME_TO_SIGIL } from '@enscribejs/enscribe/core/tagname-sigil-map';
import { parse as parseTag } from '@enscribejs/enscribe/parser/generated/parser';
import { parseCiteInterior } from '@enscribejs/enscribe/interpreter/lib/cite-items';
import { makeTag, makeOpaqueTag } from '@enscribejs/enscribe/core/tag';
// The targets are the serializer's own list: a target added there is tested here.
import { serializeCanonical, inlineToCanonicalSource, SERIALIZER_TARGETS as TARGETS } from '../src/serialize-canonical.js';
// The round-trip law as the guards state it.
import { render, renderTree, brokenLaws } from './round-trip-law.js';

/** Every node of a tree, in document order — through `children` and parsed tag `content`. */
function* nodesOf(node) {
  if (!node || typeof node !== 'object') return;
  yield node;
  for (const key of ['children', 'content']) if (Array.isArray(node[key])) for (const child of node[key]) yield* nodesOf(child);
}
const isTag = (node) => node.type === 'enscribeTag';
const isError = (node) => node.type === 'enscribeTagError' || node.type === 'enscribeParseError';

/** The first enscribeTag named `tagname` in a lift tree (document order). */
const findTag = (tree, tagname) => [...nodesOf(tree)].find((node) => isTag(node) && node.tagname === tagname) ?? null;

// ── Attributes: every field of a tag node survives every form ────────────────────────────
//
// `defaultEnscribeTagAttrs()` is the single statement of a tag node's attribute block. Each
// of its fields is either an attribute the serializer writes (one sample below) or is named
// in NOT_AN_ATTRIBUTE with the reason. A field added to the factory lands in neither list
// and fails here — so a new field cannot be added without the serializer handling it or
// this file saying why it need not.
const ATTRIBUTE_SAMPLES = {
  id:         ['#key'],
  classes:    ['.wide', '.wide .tall'],
  atRefs:     ['@fig:one'],
  positional: ['python', '[one, two]', 'python [one, "two, three"] last'], // a word; a bracketed list; both
  kwargs:     ['width=50%'],
  booleans:   ['-numbered', '+wide -numbered'],
};
// Every field at once: the first sample of each.
const ALL_FIELDS_SAMPLE = Object.values(ATTRIBUTE_SAMPLES).map((samples) => samples[0]).join(' ');
const NOT_AN_ATTRIBUTE = {
  rawArgs:     'the verbatim source text of the attributes above, kept for tags whose arguments are their own language (cite)',
  selfClosing: 'the form the tag was written in (`<tag />`), not an attribute of it',
};

// Every form a tag can be written in, with ATTRS marking where its attributes go: the three
// named forms, and the sigil form of every tag the cipher map gives a sigil that takes settings.
const NAMED_FORMS = [
  { tagname: 'aside', source: '<aside ATTRS | Alpha bravo.>\n' },
  { tagname: 'aside', source: '<aside ATTRS>\nAlpha bravo.\n\nCharlie delta.\n</aside>\n' },
  { tagname: 'hr',    source: 'Alpha.\n\n<hr ATTRS />\n\nBravo.\n' },
];
// The named tags of mathematics, where a math tag's attributes are written (#482). Every
// form is checked on them, but for an awkward value that ends in `/`, which cannot yet be
// written last in a long-form opener (#962: the aside's long form above loses its content
// there, and a math tag gets the writer's marker; mathSettingsNeverInASign holds that case).
const MATH_NAMED_FORMS = [
  { tagname: 'display-math', source: 'Alpha.\n\n<display-math ATTRS>\nbravo\n</display-math>\n\nCharlie.\n' },
  { tagname: 'inline-math', source: 'Alpha <inline-math ATTRS>bravo</inline-math> charlie.\n' },
];
// A sign that takes no settings is no form for attributes: everything between a math sign's
// signs is the formula (#482, ruled 2026-12-24), and a math tag's attributes are written in its
// named tag. Which signs take settings is the grammar's, asked here as the writer asks it.
const takesSettings = (sigil) => parseTag(`<${sigil} #probe | x ${sigil}>`).id === 'probe';
const SIGIL_FORMS = Object.entries(TAGNAME_TO_SIGIL).filter(([, sigil]) => takesSettings(sigil)).map(([tagname, sigil]) => ({
  tagname,
  source: `Alpha.\n\n<${sigil} ATTRS | bravo ${sigil}>\n\nCharlie.\n`,
}));

const attributeBlock = (node) =>
  Object.fromEntries(Object.keys(defaultEnscribeTagAttrs()).filter((f) => !(f in NOT_AN_ATTRIBUTE)).map((f) => [f, node[f]]));

/** Is the attribute field `field` of a tag node filled in? (id: not null; the others: not empty.) */
const isSet = (node, field) => (node[field] !== null && typeof node[field] === 'object' ? Object.keys(node[field]).length > 0 : node[field] != null);

function attributeFieldsSurviveEveryForm() {
  for (const field of Object.keys(defaultEnscribeTagAttrs())) {
    assert.ok(field in ATTRIBUTE_SAMPLES || field in NOT_AN_ATTRIBUTE,
      `tag-node field "${field}" is new: the serializer must write it (add a sample here) or this file must say why it is not an attribute`);
  }
  let checks = 0;
  const cases = [
    ...Object.entries(ATTRIBUTE_SAMPLES).flatMap(([field, samples]) => samples.map((sample) => ({ fields: [field], sample }))),
    { fields: Object.keys(ATTRIBUTE_SAMPLES), sample: ALL_FIELDS_SAMPLE },
  ];
  for (const { fields, sample } of cases) {
    for (const { tagname, source } of [...NAMED_FORMS, ...MATH_NAMED_FORMS, ...SIGIL_FORMS]) {
      const before = findTag(liftToCanonicalMdast(source.replace('ATTRS', sample)), tagname);
      assert.ok(before, `sample source for <${tagname}> with ${sample} parses to a <${tagname}> node`);
      for (const field of fields) assert.ok(isSet(before, field), `${sample} on <${tagname}> parses into the node's ${field} (the premise of this test)`);
      for (const target of TARGETS) {
        const written = serializeCanonical(liftToCanonicalMdast(source.replace('ATTRS', sample)), { target });
        const after = findTag(liftToCanonicalMdast(written), tagname);
        assert.ok(after, `<${tagname}> with ${sample} is still a <${tagname}> after serializing to ${target}: ${JSON.stringify(written)}`);
        assert.deepStrictEqual(attributeBlock(after), attributeBlock(before),
          `${fields.join(' + ')} (${sample}) on <${tagname}> survives serializing to ${target}: ${JSON.stringify(written)}`);
        checks++;
      }
    }
  }
  return checks;
}

// A flag has a second home: the gate keeps some flags in `kwargs` as real booleans (a
// structured child's `+corresponding`). It must come back as a flag, not as `name=true`.
function flagKeptInKwargsSurvives() {
  const source = '<meta>\n<author +corresponding | Ada Lovelace>\n</meta>\n\nAlpha.\n';
  const before = findTag(liftToCanonicalMdast(source), 'author');
  assert.strictEqual(before.kwargs.corresponding, true, 'the gate keeps +corresponding in kwargs as a boolean (the premise of this test)');
  for (const target of TARGETS) {
    const written = serializeCanonical(liftToCanonicalMdast(source), { target });
    const after = findTag(liftToCanonicalMdast(written), 'author');
    assert.deepStrictEqual(attributeBlock(after), attributeBlock(before), `a boolean-valued kwarg survives serializing to ${target}: ${JSON.stringify(written)}`);
  }
}

// ── Attribute values: whatever the value, it reads back as itself ────────────────────────
//
// A value stands in one of two places: after `name=`, or as an item of a bracketed list
// (`[a, b]`). In each the serializer writes it bare when the grammar reads the bare spelling
// back, and quoted otherwise; it asks the grammar's parser rather than keeping a copy of
// its rules. The values below sit on both sides of that line, and the spelling is checked
// too: a serializer that quoted everything would read back correctly and still be wrong
// (bare is the house style of canonical output). (Not here: a value holding both quote
// characters, or a line break, which quoted-values.test.js holds, by the rule of #573.)
const AWKWARD_VALUES = {
  // A value may begin with `-`, `+` or `@` after `=` (#849, ruled 2026-12-18), so those three are bare now.
  bareAfterEquals: ['plain', '50%', '3', 'true', 'α', 'a=b', 'a/', 'a\\b', 'a\\', '#sec', '.cls', './next.html', '@fig:x', '-neg', '+pos'],
  quotedAfterEquals: ['[x]', 'a]b', 'a,b', 'a b', 'a|b', 'a>b', 'a<b', '',
    "it's", 'say "hi"', 'https://example.org/a,b?c=d&e=f'],
};
const ALL_AWKWARD_VALUES = Object.values(AWKWARD_VALUES).flat();
const isQuoted = (written, value) => written.includes(`"${value}"`) || written.includes(`'${value}'`);

function attributeValuesReadBack() {
  let checks = 0;
  for (const { tagname, source, math } of [...NAMED_FORMS, ...MATH_NAMED_FORMS.map((f) => ({ ...f, math: true })), ...SIGIL_FORMS]) {
    for (const value of ALL_AWKWARD_VALUES.filter((v) => !(math && v.endsWith('/')))) {   // #962, above
      const tree = liftToCanonicalMdast(source.replace('ATTRS', 'width=PLACEHOLDER'));
      findTag(tree, tagname).kwargs.width = value;
      for (const target of TARGETS) {
        const written = serializeCanonical(tree, { target });
        const after = findTag(liftToCanonicalMdast(written), tagname);
        assert.ok(after, `the <${tagname}> carrying width=${JSON.stringify(value)} is still a tag after serializing to ${target}: ${JSON.stringify(written)}`);
        assert.deepStrictEqual(attributeBlock(after), { ...attributeBlock(findTag(tree, tagname)) },
          `attribute value ${JSON.stringify(value)} on <${tagname}> reads back as itself after serializing to ${target}: ${JSON.stringify(written)}`);
        assert.strictEqual(isQuoted(written, value), AWKWARD_VALUES.quotedAfterEquals.includes(value),
          `attribute value ${JSON.stringify(value)} is written ${AWKWARD_VALUES.quotedAfterEquals.includes(value) ? 'quoted' : 'bare'} (target ${target}): ${JSON.stringify(written)}`);
        checks++;
      }
    }
  }
  return checks;
}

// The same values as the items of one bracketed list — each with an item after it, which is
// where a bare item can go wrong (`a\` before a `,` would read as an escaped comma).
function listItemsReadBack() {
  const items = [...ALL_AWKWARD_VALUES, 'last'];
  for (const { tagname, source } of [...NAMED_FORMS, ...MATH_NAMED_FORMS, ...SIGIL_FORMS]) {
    const tree = liftToCanonicalMdast(source.replace('ATTRS', '[x]'));
    assert.deepStrictEqual(findTag(tree, tagname).positional, [['x']], `[x] on <${tagname}> parses to one list positional (the premise of this test)`);
    findTag(tree, tagname).positional = ['word', items];
    for (const target of TARGETS) {
      const written = serializeCanonical(tree, { target });
      const after = findTag(liftToCanonicalMdast(written), tagname);
      assert.ok(after, `the <${tagname}> carrying a bracketed list is still a tag after serializing to ${target}: ${JSON.stringify(written)}`);
      assert.deepStrictEqual(attributeBlock(after), { ...attributeBlock(findTag(tree, tagname)) },
        `a bracketed list reads back item for item on <${tagname}> after serializing to ${target}: ${JSON.stringify(written)}`);
    }
    assert.ok(serializeCanonical(tree).includes('[plain, 50%, '), `items the grammar reads bare are written bare: ${JSON.stringify(serializeCanonical(tree))}`);
  }
  return items.length;
}

// ── A tag whose arguments are their own language: <cite> ─────────────────────────────────
//
// The interior of a <cite> is written by the module that reads it (cite-items.js; its own
// test checks the two halves are inverses). What is bound here is that the serializer goes
// through it for BOTH shapes of cite node: a parsed one (the interior verbatim) and one an
// importer built (keys in the @ref channel, no verbatim interior).
function citeInteriorsSurvive() {
  const keysRead = (source) => {
    const cite = findTag(liftToCanonicalMdast(source), 'cite');
    return parseCiteInterior(cite.rawArgs).items.map((item) => [item.key, item.label, item.locator]);
  };
  // The node the importers build (jats-import/index.js citeNode): the factory's tag with
  // the keys in the @ref channel, null content, and no `rawArgs` field at all.
  const importerCite = { ...makeTag('cite'), atRefs: ['a', 'b'], content: null };
  assert.ok(!('rawArgs' in importerCite), 'an importer-built cite has no verbatim interior (the premise of this test)');
  const imported = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'See ' }, importerCite, { type: 'text', value: '.' }] }] };
  for (const target of TARGETS) {
    const parsed = 'See <cite see @a, ch. 3; @b, pp. 10-12>.\n';
    const written = serializeCanonical(liftToCanonicalMdast(parsed), { target });
    assert.deepStrictEqual(keysRead(written), keysRead(parsed), `a parsed cite keeps its items after serializing to ${target}: ${JSON.stringify(written)}`);

    const synthesized = serializeCanonical(imported, { target });
    assert.deepStrictEqual(keysRead(synthesized).map(([key]) => key), ['a', 'b'],
      `an importer-built two-key cite reads back as two items after serializing to ${target}: ${JSON.stringify(synthesized)}`);
  }
}

// ── A `|` inside raw sigil content ───────────────────────────────────────────────────────
//
// In a code sign the first `|` separates attributes from content, so raw content that holds a
// `|` of its own must come back with the separator written ahead of it. In a math sign every
// `|` is the formula's (#482), so the leading bar here is part of the formula and must come
// back as such. Checked for every sigil whose content is raw text — taken from the cipher map,
// so a sigil added there is covered here.
// A math sign takes no settings (#482): a math tag's settings are never written in its sign, also
// where its named tag cannot be written. A setting that ends in `/` is one such place today
// (#962); there the writer leaves its marker and says so, and never a sign that reads the
// settings back as part of the formula.
function mathSettingsNeverInASign() {
  for (const { tagname, source } of MATH_NAMED_FORMS) {
    const tree = liftToCanonicalMdast(source.replace('ATTRS', 'width=PLACEHOLDER'));
    findTag(tree, tagname).kwargs.width = 'a/';
    for (const target of TARGETS) {
      const markers = [];
      const written = serializeCanonical(tree, { target, onNoSourceForm: (node) => markers.push(node.tagname) });
      assert.ok(!/<\$/.test(written), `<${tagname} width=a/> is not written as a sign (target ${target}): ${JSON.stringify(written)}`);
      const after = findTag(liftToCanonicalMdast(written), tagname);
      assert.ok(after?.kwargs.width === 'a/' || markers.includes(tagname),
        `<${tagname} width=a/> reads back with its setting, or the writer says it could not write it (target ${target}): ${JSON.stringify(written)}`);
    }
  }
  return MATH_NAMED_FORMS.length;
}

// A math tag with settings is written in its named tag (#482), which pipe content does not read whole when it spans
// lines (#812). So the tag around it must be written in a form that holds it, as around any text written as it
// stands: a note holding a labelled display, or a labelled formula, keeps it in every target.
function mathWithSettingsKeepsItsPlace() {
  const cases = [
    { source: '<note>\nFirst.\n\n<display-math #eq:a>\nx > 1\ny = 2\n</display-math>\n</note>\n', tag: 'display-math', id: 'eq:a', holds: 'x > 1' },
    { source: 'Para one.\n\n<note>\nFirst.\n\n<display-math #eq:a>\nx > 1\ny = 2\n</display-math>\n</note>\n', tag: 'display-math', id: 'eq:a', holds: 'x > 1' },
    { source: 'A claim<note>see <inline-math #m>a >\nb</inline-math> here</note> and more.\n', tag: 'inline-math', id: 'm', holds: 'a >' },
  ];
  for (const { source, tag, id, holds } of cases) {
    const before = findTag(findTag(liftToCanonicalMdast(source), 'note'), tag);
    assert.ok(before?.id === id && before.content.includes(holds), `${JSON.stringify(source)} parses to a note holding the <${tag} #${id}> (the premise of this test)`);
    for (const target of TARGETS) {
      const written = serializeCanonical(liftToCanonicalMdast(source), { target });
      const after = findTag(findTag(liftToCanonicalMdast(written), 'note'), tag);
      assert.ok(after?.id === id && after.content === before.content,
        `the note keeps its <${tag} #${id}> and all its formula (target ${target}): ${JSON.stringify(written)}`);
    }
  }
  return cases.length;
}

function rawContentWithPipeSurvives() {
  let sigils = 0;
  for (const [tagname, sigil] of Object.entries(TAGNAME_TO_SIGIL)) {
    const source = `Alpha.\n\n<${sigil} | a|b ${sigil}>\n\nCharlie.\n`;
    const before = findTag(liftToCanonicalMdast(source), tagname);
    if (typeof before.content !== 'string') continue; // a section sigil: its content is a parsed title
    sigils++;
    assert.ok(before.content.includes('a|b'), `<${sigil} | a|b ${sigil}> parses to raw content holding the pipe (the premise of this test)`);
    for (const target of TARGETS) {
      const written = serializeCanonical(liftToCanonicalMdast(source), { target });
      const after = findTag(liftToCanonicalMdast(written), tagname);
      assert.ok(after, `<${tagname}> is still a <${tagname}> after serializing to ${target}: ${JSON.stringify(written)}`);
      assert.strictEqual(after.content, before.content, `raw content holding a | survives in the ${sigil} sigil, target ${target}: ${JSON.stringify(written)}`);
      assert.deepStrictEqual(attributeBlock(after), attributeBlock(before), `…and gains no attribute, target ${target}: ${JSON.stringify(written)}`);
    }
  }
  return sigils;
}

// A sign's separator is written only where the reader needs it: it is asked whether it reads the sign without one as
// the same content and no attributes (escape-rules-spec.md, "Writing text back"). Code whose words before a `|` are no
// attributes is written as it reads; code whose words could be (`a | b`: `a` would be a language) is set off by a space,
// as a code sign takes no settings after a space (shorthand-syntax.md).
function aSignsSeparatorOnlyWhereNeeded() {
  const CASES = [
    // [source, the sign as lower writes it]
    ['Words <`<note | x >`> here.\n', '<`<note | x >`>'],
    ['Words <`<# #sec:a | A #>`> here.\n', '<`<# #sec:a | A #>`>'],
    ['Words <` a | b `> here.\n', '<` a | b `>'],
    ['<``` |\n<title | T>\n```>\n', '<```\n<title | T>\n```>'],
  ];
  for (const [source, sign] of CASES) {
    const written = serializeCanonical(liftToCanonicalMdast(source), { target: 'shorthand' });
    assert.ok(written.includes(sign), `lower writes ${JSON.stringify(sign)}: ${JSON.stringify(written)}`);
    sourceHolds(source, 'shorthand');
  }
}

// `lower` writes a link's address as its first word where the step that reads a tag reads it back as where the link
// leads (lift-lower-round-trip.md, "A link's address as its first word"); `lift` writes `href=`.
function aLinksAddressIsItsFirstWord() {
  const CASES = [
    // [source, what lower writes, what lift writes]
    ['See <a https://example.org | the site>.\n', '<a https://example.org | the site>', '<a href=https://example.org | the site>'],
    ['See <a href=design | the design>.\n', '<a design | the design>', '<a href=design | the design>'],
    ['A <a try-it.html +download | copy>.\n', '<a try-it.html +download | copy>', '<a href=try-it.html +download | copy>'],
    ['A <a href="my page.html" | page>.\n', '<a href="my page.html" | page>', '<a href="my page.html" | page>'],
    // An attribute after the address: the step that reads a tag would place the address after it, so the link would
    // not come back as itself; it keeps href= (the review of try-it, F1).
    ['See <a href=https://example.com target=_blank rel=noopener | it>.\n', '<a href=https://example.com target=_blank rel=noopener | it>', '<a href=https://example.com target=_blank rel=noopener | it>'],
  ];
  for (const [source, lower, lift] of CASES) {
    for (const [target, expected] of [['shorthand', lower], ['markdown', lower], ['canonical', lift]]) {
      const written = serializeCanonical(liftToCanonicalMdast(source), { target });
      assert.ok(written.includes(expected), `target ${target} writes ${JSON.stringify(expected)}: ${JSON.stringify(written)}`);
      sourceHolds(source, target);
    }
  }
  // In a document that reads canonical tags only, `lower` writes the link's address first too: the form is a named
  // tag's, which that document reads; `lift` keeps href= (the review of try-it, F2).
  const strict = '<config strict-mode=canonical />\n\nSee <a https://example.org | the site>.\n';
  for (const [command, target, expected] of [['lower', 'shorthand', '<a https://example.org | the site>'], ['lift', 'canonical', '<a href=https://example.org | the site>']]) {
    const written = serializeCanonical(liftToCanonicalMdast(strict), { target });
    assert.ok(written.includes(expected), `${command} in a strict-mode=canonical document writes ${JSON.stringify(expected)}: ${JSON.stringify(written)}`);
  }
}

// ── Totality: no node type serializes to nothing ─────────────────────────────────────────
//
// A node type the serializer has no case for must never vanish and must never be guessed
// at: a visible marker naming the type is written where the node stood. Checked with types
// that do not exist, at block and at inline position, with and without children — so the
// rule is about "any type without a case", not about a list of known ones.
function unknownNodeTypesLeaveAMarker() {
  const tree = {
    type: 'root',
    children: [
      { type: 'paragraph', children: [{ type: 'text', value: 'Alpha ' }, { type: 'inventedInline', value: 'x' }, { type: 'text', value: ' bravo.' }] },
      { type: 'inventedBlock', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Charlie.' }] }] },
      { type: 'paragraph', children: [{ type: 'inventedInlineParent', children: [{ type: 'text', value: 'delta' }] }] },
    ],
  };
  for (const target of TARGETS) {
    const written = serializeCanonical(tree, { target });
    for (const type of ['inventedInline', 'inventedBlock', 'inventedInlineParent']) {
      assert.ok(written.includes(`"${type}"`), `a "${type}" node leaves a marker naming it (target ${target}): ${JSON.stringify(written)}`);
    }
    assert.ok(written.includes('Alpha ') && written.includes(' bravo.'), `the nodes around an unknown one are still written (target ${target})`);
    assert.ok(!written.includes('Charlie') && !written.includes('delta'), `an unknown node's children are not guessed at (target ${target}): ${JSON.stringify(written)}`);
  }
}

// What the serializer has to report, it hands to its caller as a fact, through an optional
// callback (#489; delivery-modes.md §Diagnostics, "Commands that write source"). It builds
// no message, and a listener changes nothing that is written.
//
// onNoSourceForm(node): once for each marker, with the node itself (so with its position).
// Checked with a node the serializer has no case for in each kind of place it writes: a
// paragraph, the root, a tag's pipe content and its long-form content, a section title, a
// list item, a blockquote, and a tag that has a markdown idiom.
function theMarkerIsHandedToTheCaller() {
  const text = (value) => ({ type: 'text', value });
  const paragraph = (...children) => ({ type: 'paragraph', children });
  const placed = { // in document order
    inParagraph: { type: 'inventedInParagraph', position: { start: { line: 1, column: 7 }, end: { line: 1, column: 8 } } },
    atRoot: { type: 'inventedAtRoot', children: [paragraph(text('Charlie.'))] },
    inPipeContent: { type: 'inventedInPipeContent' },
    inLongForm: { type: 'inventedInLongForm' },
    inSectionTitle: { type: 'inventedInSectionTitle' },
    inListItem: { type: 'inventedInListItem' },
    inBlockquote: { type: 'inventedInBlockquote' },
    inIdiom: { type: 'inventedInIdiom' },
  };
  const tree = {
    type: 'root',
    children: [
      paragraph(text('Alpha '), placed.inParagraph, text(' bravo.')),
      placed.atRoot,
      paragraph(text('See '), makeTag('span', [placed.inPipeContent]), text('.')),
      makeTag('aside', [paragraph(text('One.')), placed.inLongForm, paragraph(text('Two.'))]),
      makeTag('section', [paragraph(text('Title '), placed.inSectionTitle)]),
      makeTag('list', [makeTag('li', [paragraph(text('item '), placed.inListItem)])]),
      { type: 'blockquote', children: [paragraph(text('quoted '), placed.inBlockquote)] },
      paragraph(makeTag('b', [text('bold '), placed.inIdiom])),
    ],
  };
  const expected = Object.values(placed);
  for (const target of TARGETS) {
    const seen = [];
    const written = serializeCanonical(tree, { target, onNoSourceForm: (node) => seen.push(node) });
    assert.equal(written, serializeCanonical(tree, { target }), `a listener changes nothing that is written (target ${target})`);
    for (const node of expected) assert.ok(written.includes(`"${node.type}"`), `a marker is written for the ${node.type} node — the premise (target ${target}): ${JSON.stringify(written)}`);
    assert.equal(seen.length, written.match(/\?\?serializer: no source form/g).length, `one call for each marker written (target ${target})`);
    assert.ok(seen.length === expected.length && seen.every((node, i) => node === expected[i]), `each call is given the node itself, in document order (target ${target})`);
  }
}

// onRegisterNotRead({ asked, written, strictMode }): once, when the document's strict mode
// does not read the target that was asked for, and a longer one is written in its place.
function theRegisterSwapIsHandedToTheCaller() {
  // Strict mode → the target asked for → what is written in its place. Absent: no swap.
  const SWAPS = { off: {}, sigil: { markdown: 'shorthand' }, canonical: { shorthand: 'canonical', markdown: 'canonical' } };
  for (const [strictMode, swaps] of Object.entries(SWAPS)) {
    for (const target of TARGETS) {
      const source = `<config strict-mode=${strictMode} />\n\n<section | A title>\n\nSome <b | bold> text.\n`;
      const seen = [];
      const written = serializeCanonical(liftToCanonicalMdast(source), { target, onRegisterNotRead: (event) => seen.push(event) });
      assert.equal(written, serializeCanonical(liftToCanonicalMdast(source), { target }), `a listener changes nothing that is written (strict-mode=${strictMode}, target ${target})`);
      assert.deepStrictEqual(seen, swaps[target] ? [{ asked: target, written: swaps[target], strictMode }] : [],
        `strict-mode=${strictMode}, target ${target}: ${swaps[target] ? 'the swap is handed out once, with its facts' : 'no swap, so no call'}`);
    }
  }
}

// A listener belongs to one call. It is gone when that call ends — also when the call
// throws — so a later write can never report to an earlier call's listener. (The listener is
// held for the length of the call the way the target is; inlineToCanonicalSource, which the
// JATS importer calls outside any serializeCanonical call, has none.)
function aListenerDoesNotOutliveItsCall() {
  const unknown = { type: 'inventedInline', value: 'x' };
  const tree = { type: 'root', children: [{ type: 'paragraph', children: [unknown] }] };
  let calls = 0;
  serializeCanonical(tree, { onNoSourceForm: () => { calls++; } });
  assert.equal(calls, 1, 'the listener hears its own call');
  inlineToCanonicalSource([unknown]);
  serializeCanonical(tree);
  assert.equal(calls, 1, 'a later write with no listener reports to no one');

  let throwing = 0;
  assert.throws(() => serializeCanonical(tree, { onNoSourceForm: () => { throwing++; throw new Error('listener failed'); } }), /listener failed/,
    'a throw inside the call comes out of it');
  inlineToCanonicalSource([unknown]);
  serializeCanonical(tree);
  assert.equal(throwing, 1, 'a call that threw leaves no listener behind');
}

// A listener may call back into the serializer — to write the lost node's children as source,
// say. Each call has its own target and its own listener, so the write in flight is not
// touched, and a nested write's markers are not reported to the outer listener.
function aListenerMayCallBackIntoTheSerializer() {
  const inner = { type: 'inventedInner' };
  const first = { type: 'inventedFirst', children: [{ type: 'text', value: 'kept ' }, inner] };
  const second = { type: 'inventedSecond' };
  const paragraph = (...children) => ({ type: 'paragraph', children });
  const tree = {
    type: 'root',
    children: [paragraph(first), makeTag('section', [paragraph({ type: 'text', value: 'After' })]), paragraph(second)],
  };
  for (const target of TARGETS) {
    const plain = serializeCanonical(tree, { target });

    // The listener writes a node's children with inlineToCanonicalSource.
    const heard = [], quoted = [];
    const whileQuoting = serializeCanonical(tree, { target, onNoSourceForm: (node) => { heard.push(node); quoted.push(inlineToCanonicalSource(node.children ?? [])); } });
    assert.equal(whileQuoting, plain, `a listener that writes inline source changes nothing in the write in flight (target ${target})`);
    assert.ok(heard.length === 2 && heard[0] === first && heard[1] === second, `…and hears its own call's markers only, not the nested write's (target ${target}): heard ${heard.map((node) => node.type)}`);
    assert.ok(quoted[0].startsWith('kept ') && quoted[0].includes('"inventedInner"'), `the nested write did write a marker of its own — the premise (target ${target}): ${JSON.stringify(quoted[0])}`);

    // The listener runs a whole call of its own, in another target, with its own listener.
    const heardOuter = [], heardNested = [];
    const whileNesting = serializeCanonical(tree, { target, onNoSourceForm: (node) => {
      heardOuter.push(node);
      serializeCanonical({ type: 'root', children: [paragraph(inner)] }, { target: 'canonical', onNoSourceForm: (nested) => heardNested.push(nested) });
    } });
    assert.equal(whileNesting, plain, `a nested call leaves the outer call its target (target ${target}): ${JSON.stringify(whileNesting)}`);
    assert.ok(heardOuter.length === 2 && heardOuter[0] === first && heardOuter[1] === second, `…and its listener (target ${target}): ${heardOuter.map((node) => node.type)}`);
    assert.ok(heardNested.length === 2 && heardNested.every((node) => node === inner), `the nested calls hear their own markers (target ${target})`);
  }
}

// Tag content that holds a block is written in the long form — the one form that holds
// blocks — whatever else it holds. (No parser output mixes bare text with a block; a tree
// built by hand, or by an importer, can.)
function contentHoldingABlockTakesTheLongForm() {
  const paragraph = (value) => ({ type: 'paragraph', children: [{ type: 'text', value }] });
  // A list is the `<list>` tag holding `<li>` tags from the gate on (lists.md, "One shape"; #484).
  const list = makeTag('list', [makeTag('li', [paragraph('one')])]);
  const tree = { type: 'root', children: [makeTag('aside', [{ type: 'text', value: 'Alpha' }, list])] };
  for (const target of TARGETS) {
    const written = serializeCanonical(tree, { target });
    assert.ok(written.includes('Alpha') && written.includes('one'), `text and a list in one tag are both written (target ${target}): ${JSON.stringify(written)}`);
    assert.ok(!written.includes('??serializer'), `…and the list is not pushed into pipe form, where it has no source form (target ${target}): ${JSON.stringify(written)}`);
  }
}

// Content made only of tags (#483; lift-lower-round-trip.md, "Pipe content or the long form"). A
// tag that sits in a line of text (source_position: inline) is phrasing, so content holding one is
// pipe content: written one per line, `<kbd | Ctrl>` and `<kbd | V>` would each be a line that is
// paragraph text, and would read back as paragraphs inside the <dt>. Content made only of block
// tags still goes one child per line, where a lone block tag reads back as itself.
function contentOfTagsThatSitInALineIsPipeContent() {
  const text = (value) => ({ type: 'text', value });
  const dt = makeTag('dt', [makeTag('kbd', [text('Ctrl')]), makeTag('kbd', [text('V')])]);
  for (const target of TARGETS) {
    const written = serializeCanonical({ type: 'root', children: [dt] }, { target });
    assert.ok(written.includes('<dt | <kbd | Ctrl><kbd | V>>'), `two <kbd> in a <dt> are written as pipe content (target ${target}): ${JSON.stringify(written)}`);
    const back = findTag(liftToCanonicalMdast(written), 'dt');
    assert.deepEqual(back?.content?.map((n) => n.tagname ?? n.type), ['kbd', 'kbd'], `…and read back as the <dt>'s two <kbd> (target ${target}): ${JSON.stringify(written)}`);
  }
  const dl = makeTag('dl', [makeTag('dt', [text('Term')]), makeTag('dd', [{ type: 'paragraph', children: [text('Meaning.')] }])]);
  for (const target of TARGETS) {
    const written = serializeCanonical({ type: 'root', children: [dl] }, { target });
    assert.ok(/<dl>\n<dt \| Term>\n+<dd \| Meaning\.>\n<\/dl>/.test(written), `a <dl> of block tags is written one child per line (target ${target}): ${JSON.stringify(written)}`);
    const back = findTag(liftToCanonicalMdast(written), 'dl');
    assert.deepEqual(back?.content?.map((n) => n.tagname ?? n.type), ['dt', 'dd'], `…and reads back as its <dt> and <dd> (target ${target}): ${JSON.stringify(written)}`);
  }
}

// A tag that sits in a line of text, written in the multi-line long form on lines of its own, is a
// paragraph holding it, as its one-line spellings are (#596; lift-lower-round-trip.md, "Pipe content or
// the long form"): it is written back as that paragraph holds it, and reads back. The four inputs are the
// independent review's F1 on #483; under #596 the law still holds for each.
function aBareTagThatSitsInALineReadsBack() {
  const inputs = [
    '<b>\nWarning.\n</b>\n',
    'Words.\n<note>\nA note.\n</note>\n',
    '<aside>\n<em>\nStressed.\n</em>\n</aside>\n',
    '<cite @k>\n</cite>\n',
  ];
  for (const source of inputs) for (const target of TARGETS) sourceHolds(source, target);
  return inputs.length;
}

// Content that holds raw HTML is written in the long form (#624; lift-lower-round-trip.md, "Pipe
// content or the long form"): raw HTML is written as it stands, so its `>` cannot be escaped, and in
// pipe content it would end the tag. Every input written for #624: as an author writes them, and the
// tree an importer builds for #624's own line (an italic holding a comment), under the law.
function contentHoldingRawHtmlTakesTheLongForm() {
  const sources = [
    'Alpha *bravo <!-- charlie --> delta* echo.\n',
    'Foxtrot <b>golf <!-- hotel --> india</b> juliet.\n',
    'Kilo <i>lima <b>mike <!-- november --> oscar</b> papa</i> quebec.\n',
    '## Methods <!-- draft --> and data\n\nBody.\n',
    '<aside>\nSome <!-- d --> words.\n</aside>\n',
    // A line break in it: the long form opened in a sentence reaches its closer in its paragraph (#596).
    'Lima *mike\nnovember <!-- oscar --> papa* quebec.\n',
  ];
  for (const source of sources) for (const target of TARGETS) sourceHolds(source, target);
  const text = (value) => ({ type: 'text', value });
  const italic = makeTag('i', [text('bravo '), { type: 'html', value: '<!-- charlie -->' }, text(' delta')]);
  const tree = { type: 'root', children: [{ type: 'paragraph', children: [text('Alpha '), italic, text(' echo.')] }] };
  for (const target of TARGETS) treeHolds(tree, target, "#624's line as an importer builds it");
  const written = serializeCanonical(tree, { target: 'canonical' });
  assert.ok(written.includes('<i>bravo <!-- charlie --> delta</i>'), `the italic is written in the long form: ${JSON.stringify(written)}`);
  return sources.length + 1;
}

// ── Code and mathematics are written between delimiters they do not hold (#488; escape-rules-spec.md,
//    "Writing text back"). The sigil where it holds them, else the long form, else the sigil with its bar;
//    what none holds is marked and said. The tag around a text written as it stands is written so that the
//    text stands in it (lift-lower-round-trip.md, "Text written as it stands").

const text = (value) => ({ type: 'text', value });
const paragraph = (...children) => ({ type: 'paragraph', children });
const documentOf = (...children) => ({ type: 'root', children });
const codeTag = (code, opts = {}) => makeOpaqueTag('inline-code', code, { contentHandler: 'code', ...opts });

// Where code can stand, each as the tree that holds it there.
const CODE_PLACES = {
  'a sentence': (n) => documentOf(paragraph(text('Words '), n, text(' after.'))),
  'alone': (n) => documentOf(paragraph(n)),
  'a note': (n) => documentOf(paragraph(text('Words'), makeTag('note', [paragraph(text('see '), n, text(' here'))]), text('.'))),
  'a heading': (n) => documentOf(makeTag('section', [paragraph(text('Use '), n, text(' now'))]), paragraph(text('Text.'))),
  'bold': (n) => documentOf(paragraph(text('A '), makeTag('b', [paragraph(text('see '), n, text(' x'))]), text(' c'))),
  'a list item': (n) => documentOf(makeTag('list', [makeTag('li', [paragraph(text('see '), n, text(' here'))])])),
  'a quotation': (n) => documentOf({ type: 'blockquote', children: [paragraph(text('see '), n)] }),
  'a caption': (n) => documentOf(makeTag('fig', [makeTag('caption', [paragraph(text('see '), n, text(' here'))])], { kwargs: { src: 'a.png' } })),
  'a note of two paragraphs': (n) => documentOf(paragraph(text('Words'), makeTag('note', [paragraph(text('see '), n, text(' here')), paragraph(text('Two.'))]), text('.'))),
  'a quotation in a quotation': (n) => documentOf({ type: 'blockquote', children: [{ type: 'blockquote', children: [paragraph(text('see '), n)] }] }),
};
// The two places where only pipe content reads: a long form does not reach past a blank line in a sentence
// (#669), nor hold a tag of its own name. Code in its long form stands there, read whole on its line (#812), unless
// it holds its own closer.
const ONLY_PIPE_CONTENT = ['a note of two paragraphs', 'a quotation in a quotation'];

/** Write `tree` in `target`: the source, and the nodes it says have no source form. */
function writeAndListen(tree, target) {
  const lost = [];
  return { written: serializeCanonical(tree, { target, onNoSourceForm: (node) => lost.push(node) }), lost };
}

// Every code of one, two or three of these pieces, in every place and every target, with a paragraph after it: it reads
// back as it was with the words around it, or it is said to have no source form. It is never written wrong.
function codeReadsBackWhateverItHolds() {
  const pieces = ['`', '>', '|', '<', '\\', 'a', ' ', '</inline-code>', '`>'];
  const codes = new Set(['']);
  for (const a of pieces) for (const b of ['', ...pieces]) for (const c of ['', 'x', '>']) codes.add(a + b + c);
  let tried = 0;
  for (const code of codes) for (const [place, make] of Object.entries(CODE_PLACES)) for (const target of TARGETS) {
    const tree = make(codeTag(code));
    tree.children.push(paragraph(text('Next.')));
    const { written, lost } = writeAndListen(tree, target);
    const label = `code ${JSON.stringify(code)} in ${place} (target ${target}): ${JSON.stringify(written)}`;
    tried++;
    if (lost.length > 0) {
      const longOnly = code.includes('`>') || code.startsWith('`');
      const hasNoForm = longOnly && ((code.includes('`>') && code.includes('</inline-code>')) || (ONLY_PIPE_CONTENT.includes(place) && code.includes('</inline-code>')));
      assert.ok(hasNoForm && lost.length === 1 && lost[0].tagname === 'inline-code', `only code that no form holds is said to have none: ${label}`);
      assert.ok(written.includes('??serializer: no source form for a "inline-code" tag??'), `…and a marker stands in its place: ${label}`);
      continue;
    }
    const back = liftToCanonicalMdast(written);
    const wordsOf = (tree) => [...nodesOf(tree)].filter((n) => n.type === 'text').map((n) => n.value).join('');
    assert.deepEqual([...nodesOf(back)].filter((n) => n.tagname === 'inline-code').map((n) => n.content), [code], `the code reads back: ${label}`);
    assert.ok(![...nodesOf(back)].some(isError), `no error: ${label}`);
    assert.equal(wordsOf(back), wordsOf(tree), `the words around it: ${label}`);
    assert.equal(back.children.at(-1).children?.[0]?.value, 'Next.', `the next paragraph stays one: ${label}`);
  }
  return tried;
}

// Which form is written, for the hard cases and the plain ones.
function codeIsWrittenInTheRuledForm() {
  const cases = [
    [codeTag('x'), '<`x`>'],                                                   // plain: the sigil, as before
    [codeTag('a | b'), '<` a | b `>'],                                         // `a` would be a language: set off by a space
    [codeTag('tail`'), '<`tail``>'],
    [codeTag('<`x`>'), '<inline-code><`x`></inline-code>'],                     // holds the sigil's closer
    [codeTag('`lead'), '<inline-code>`lead</inline-code>'],                     // begins with a backtick (ruled)
    [codeTag('`'), '<inline-code>`</inline-code>'],
    [codeTag(''), '<inline-code></inline-code>'],
    [codeTag('`lead', { positional: ['r'], id: 'k' }), '<inline-code #k r>`lead</inline-code>'],
    [codeTag('`a</inline-code>'), '<` `a</inline-code> `>'],                    // the long form does not hold it, the sign does
    [makeOpaqueTag('inline-math', 'a $> b', { contentHandler: 'math' }), '<inline-math>a $> b</inline-math>'],
    [makeOpaqueTag('inline-math', '$', { contentHandler: 'math' }), '<inline-math>$</inline-math>'],
  ];
  for (const [node, form] of cases) for (const target of TARGETS) {
    assert.equal(serializeCanonical(documentOf(paragraph(text('A '), node, text(' b.'))), { target }), `A ${form} b.\n`, `target ${target}`);
  }
  const display = makeOpaqueTag('display-math', '\na $$> b\n', { contentHandler: 'math-display', id: 'eqn:e' });
  assert.equal(serializeCanonical(documentOf(display)), '<display-math #eqn:e>\na $$> b\n</display-math>\n');
  return cases.length + 1;
}

// As authors write them: the notations of #488's two tables, and text of other kinds that is written as it stands.
function rawTextAsAuthorsWriteItReadsBack() {
  const sources = [
    'Words `` <`x`> `` after.\n', 'Words <inline-code><`x`></inline-code> after.\n', 'Words <code><`x`></code> after.\n',
    'Words `` `lead `` after.\n', 'Words <` `lead `> after.\n', 'Words <inline-code>`lead</inline-code> after.\n',
    'Words <inline-code | hello> after.\n', 'Words <inline-code>hello</inline-code> and <inline-math>a</inline-math>.\n',
    '<display-math #eqn:e>\na = b\n</display-math>\n',
    'Words<note | see `` <`x`> `` here> after.\n', '# Use `` <`x`> `` now\n\nText.\n', '**see `` <`x`> ``**\n', '- see `` <`x`> `` here\n',
    '> see `` a `> b ``\n', '<fig src=a.png>\n<caption | see `` <`x`> `` here>\n</fig>\n',
    // `<code>` has no sigil: its `>` ended the note, the bold and the title it stood in.
    'Words <note>see <code>a > b</code> here</note> after.\n', 'Words <b>see <code>a > b</code> here</b> after.\n',
    '<section>The <code>a > b</code> test</section>\n\nText.\n',
    // …and one of several lines, in a sentence, was cut at its line break.
    'Words <code>a\nb</code> after.\n',
    // A note of two paragraphs stays pipe content, with what that holds.
    'Words<note | one `` <`x`> `` here.\n\nTwo.> after.\n', 'Words<note | one <code | a < b> here.\n\nTwo.> after.\n',
    // …and takes lines of its own where it begins one and pipe content does not hold its code.
    'Words.\n<note>\nfirst\n\nsecond <code>a > b</code> end\n</note>\n',
    // The form that held it stays (the independent review's inputs): over three lines, a quotation in a quotation, a
    // title over two lines, an error the page shows, an unknown tag.
    'We call it here <note | the function <code>f</code>\nis described in the manual\nand in the paper> and go on.\n',
    '**bold <code>a</code>\nsecond\nthird**\n', 'Text <b>one `a > b`\ntwo <code>a > b</code>\nthree</b> end.\n',
    '> > Inner with <code>x</code> in it.\n', '<## The <code>g</code> function\nand its uses ##>\n\nText.\n',
    'Alpha <note | see <code>f</code> in C:\\dir here> z.\n', 'A <mark | a <code>b</code>> c.\n',
    '<note>\n<code>\na > 1\nb\nc\n</code>\n</note>\n',
    // Code that shows a sigil's opener does not take the next paragraph in.
    'A <b>see <code><`></code> x</b> c\n\nNext.\n',
    // A backslash in pipe content is a backslash (#482, Q6).
    'Half <inline-math | \\frac{1}{2}>, <inline-code | C:\\temp> and <code | x^{2}>.\n',
  ];
  for (const source of sources) for (const target of TARGETS) sourceHolds(source, target);
  return sources.length;
}

// Where no form holds a text written as it stands, that text alone is marked, and said: the tag around it is kept.
function onlyWhatNoFormHoldsIsMarked() {
  const cases = [
    // #812: in a tag's words the long form of code is read whole on its line, so `a > b` has a form there
    // (`<code>a > b</code>`). Code that holds its own closer has none: `<code>` has no sign.
    ['Words<note | x> y.\n', paragraph(text('one '), makeOpaqueTag('code', 'a </code> > b', { contentHandler: 'code' }), text(' two')), 'one ??serializer: no source form for a "code" tag?? two'],
    ['Words<note | x> y.\n', paragraph(text('one '), { type: 'html', value: '<!-- c -->' }, text(' two')), 'one ??serializer: no source form for a "html" node?? two'],
  ];
  for (const [source, block, expected] of cases) for (const target of TARGETS) {
    const tree = liftToCanonicalMdast(source);
    findTag(tree, 'note').content = [block, paragraph(text('Last.'))];
    const { written, lost } = writeAndListen(tree, target);
    assert.equal(written, `Words<note | ${expected}\n\nLast.> y.\n`, `target ${target}`);
    assert.equal(lost.length, 1, 'one call for the one marker');
  }
}

// A document whose strict mode is `canonical` reads no sigils, so none is written into it (#490, F1).
function aStrictDocumentIsGivenNoSigil() {
  const source = '<config strict-mode=canonical />\n\n<math #eqn:m>\ny = 2\n</math>\n\nWords <inline-code>x</inline-code> and <inline-math>a</inline-math>.\n\n<code-block>\ny\n</code-block>\n';
  for (const target of TARGETS) {
    const written = serializeCanonical(liftToCanonicalMdast(source), { target });
    assert.ok(!/<[$`]/.test(written), `no sigil is written (target ${target}): ${JSON.stringify(written)}`);
    sourceHolds(source, target);
  }
}

// Inside a paragraph a tag's content is pipe content even when it holds blocks (#562): the
// paragraph is held while the tag is open, across blank lines, and a multi-line long form is read
// at block position only. A note of two paragraphs inside a sentence is the case Quarto imports.
function pipeContentInsideAParagraphHoldsBlocks() {
  const paragraph = (value) => ({ type: 'paragraph', children: [{ type: 'text', value }] });
  const note = makeTag('note', [paragraph('First paragraph.'), paragraph('Second paragraph.')]);
  const tree = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'A claim.' }, note, { type: 'text', value: ' More text.' }] }] };
  for (const target of TARGETS) {
    const written = serializeCanonical(tree, { target });
    assert.ok(written.includes('<note | First paragraph.\n\nSecond paragraph.>'), `pipe content holding two paragraphs (target ${target}): ${JSON.stringify(written)}`);
    const back = findTag(liftToCanonicalMdast(written), 'note');
    assert.deepEqual(back?.content?.map((n) => n.type), ['paragraph', 'paragraph'], `…and it reads back as the note's two paragraphs (target ${target}): ${JSON.stringify(written)}`);
  }
  // A single block that is not a paragraph is written as that block, not as phrasing. A code block is written
  // as its sign, whose closer is its own, so one holding a `>` stands in the note and reads back (#480).
  for (const value of ['x = 1\n', 'if a > b:\n    pass\n']) {
    const code = makeTag('note', [makeOpaqueTag('code-block', value, { contentHandler: 'code-block' })]);
    const one = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'A claim.' }, code, { type: 'text', value: ' More text.' }] }] };
    for (const target of TARGETS) {
      const written = serializeCanonical(one, { target });
      assert.ok(!written.includes('??serializer'), `one code block in pipe content has a source form (target ${target}): ${JSON.stringify(written)}`);
      const back = findTag(liftToCanonicalMdast(written), 'note');
      assert.deepEqual(back?.content?.map((n) => [n.tagname, n.content]), [['code-block', value]], `…and it reads back as the note's code block (target ${target}): ${JSON.stringify(written)}`);
      assert.ok(written.endsWith(' More text.\n'), `…and the sentence goes on after it (target ${target}): ${JSON.stringify(written)}`);
    }
  }
  // Its texts are tag content: a `>` in a paragraph of it does not close the note (#479).
  const brackets = makeTag('note', [paragraph('If a > b, then'), paragraph('b < a > c.')]);
  const withBrackets = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'A claim.' }, brackets, { type: 'text', value: ' More text.' }] }] };
  for (const target of TARGETS) {
    const written = serializeCanonical(withBrackets, { target });
    const back = findTag(liftToCanonicalMdast(written), 'note');
    const texts = back?.content?.map((n) => n.children?.map((c) => c.value).join(''));
    assert.deepEqual(texts, ['If a > b, then', 'b < a > c.'], `a \`>\` in a paragraph of pipe content reads back as text (target ${target}): ${JSON.stringify(written)}`);
  }
  // A Markdown heading in pipe content: its title stands in tag content too. (Only the markdown
  // target: written as a tag, a section in a note reads back with its title as phrasing, not as
  // the paragraph `##` makes, with or without a `>` in it; that difference is not this one.)
  sourceHolds('Alpha <note | First \\> 1.\n\n## Head \\> h\n\nLast.> omega.\n', 'markdown', 'a Markdown heading in pipe content');
}

// An error node is written as the source it was read from: both shapes (core/error-nodes.js),
// at block and at inline position.
function errorNodesKeepTheirSource() {
  const sources = [
    '<aside | Alpha \\z bravo.>\n',                        // inline, inside tag content: an unknown escape (a parse error with its source)
    'Alpha <u | \\z> bravo.\n',                            // the same error as the WHOLE content of a tag inside a paragraph
    '<meta>\n<title | \\z>\n</meta>\n\nAlpha.\n',          // …and of a tag at block position (it is an error only in pipe content)
    '<aside | never closed\n\nand more text.\n',            // block: a pipe tag that never closes (source variant)
    '<article>\n\nBody text with no closing tag.\n',        // block: a long-form opener that never closes (tag-fields variant)
  ];
  const errorNodes = (tree) => [...nodesOf(tree)].filter(isError).map((node) => node.source ?? node.content);
  for (const source of sources) {
    const before = errorNodes(liftToCanonicalMdast(source));
    assert.ok(before.length > 0, `${JSON.stringify(source)} parses to an error node (the premise of this test)`);
    for (const target of TARGETS) {
      const written = serializeCanonical(liftToCanonicalMdast(source), { target });
      assert.deepStrictEqual(errorNodes(liftToCanonicalMdast(written)), before, `the error node of ${JSON.stringify(source)} survives serializing to ${target}: ${JSON.stringify(written)}`);
    }
  }
}

// ── Strict mode: nothing is written in a register the document has switched off ──────────
//
// A document says which registers it reads (`<config strict-mode=…>`). Whatever target is
// asked for, the output must still be read as the same tags by that same document. Checked
// for every strict mode against every target.
function everyTargetIsReadInEveryStrictMode() {
  // What a document holds, as far as this test compares it: each tag with its attributes
  // and its raw content, and each list with its kind and length.
  const shape = (tree) => [...nodesOf(tree)].filter((node) => isTag(node) || node.type === 'list').map((node) => (isTag(node)
    ? { tag: node.tagname, ...attributeBlock(node), raw: typeof node.content === 'string' ? node.content : null }
    : { list: node.ordered === true ? 'ordered' : 'bullet', items: node.children.length }));
  for (const mode of ['off', 'sigil', 'canonical']) {
    // A raw-content sigil is in the sample where the mode reads sigils at all.
    const math = mode === 'canonical' ? '' : ', and <$ a^2 | b $> too';
    const source = `<config strict-mode=${mode} />\n\n<section #s1 .wide | A title>\n\nSome <b | bold> and <i | italic> text${math}.\n\n` +
      '<sub-section | Deeper>\n\n<list ordered>\n<li> one\n<li> two\n</list>\n\n<list>\n<li> three\n</list>\n';
    const before = shape(liftToCanonicalMdast(source));
    const tags = before.map((entry) => entry.tag ?? 'list');
    for (const expected of ['section', 'sub-section', 'b', 'i', 'list', ...(math ? ['inline-math'] : [])]) {
      assert.ok(tags.includes(expected), `the strict-mode=${mode} sample parses to a ${expected} (the premise of this test): ${JSON.stringify(tags)}`);
    }
    for (const target of TARGETS) {
      const written = serializeCanonical(liftToCanonicalMdast(source), { target });
      assert.deepStrictEqual(shape(liftToCanonicalMdast(written)), before,
        `a strict-mode=${mode} document still reads its own ${target} output as the same tags and lists: ${JSON.stringify(written)}`);
    }
  }
}

// ── Lists: the markdown idiom is used only for a list it can hold ────────────────────────
//
// Whatever arguments a list carries, whatever sits next to it and whatever is nested in it,
// the lists read back after serializing are the lists that went in: same count, same
// nesting depth, same kind, same start, same marker, same direction, same items with the
// same text. Under the markdown target this is the idiom's limit (round-trip law 6); under
// the other two it is the `<list>` form itself.
function listsSurviveWhateverTheyCarry() {
  // (Its own recursion, not nodesOf: it needs each list's nesting depth.)
  // A list is the `<list>` tag holding `<li>` tags from the gate on (lists.md, "One shape"; #484).
  const isListTag = (node) => node?.type === 'enscribeTag' && node.tagname === 'list';
  const kids = (node) => (Array.isArray(node.content) ? node.content : (node.children ?? []));
  const ownText = (node) => (isListTag(node) ? '' : node.type === 'text' ? node.value : kids(node).map(ownText).join(''));
  const signature = (node, depth = 0, out = []) => {
    if (!node || typeof node !== 'object') return out;
    const isList = isListTag(node);
    if (isList) {
      out.push({ depth, ordered: node.booleans?.ordered === true, start: node.kwargs?.start ?? null, marker: node.kwargs?.marker ?? null,
        reversed: node.booleans?.reversed === true, items: node.content.map(ownText) });
    }
    for (const key of ['children', 'content']) if (Array.isArray(node[key])) node[key].forEach((child) => signature(child, depth + (isList ? 1 : 0), out));
    return out;
  };
  const items = '<li> one\n<li> two\n';
  const nested = (outer, inner) => `<list${outer}>\n<li> one\n${inner}<li> two\n</list>\n`;
  const sources = {
    'plain':                 `<list>\n${items}</list>\n`,
    'ordered':               `<list ordered>\n${items}</list>\n`,
    'ordered start':         `<list ordered start=3>\n${items}</list>\n`,
    'marker':                `<list marker=square>\n${items}</list>\n`,
    'ordered marker':        `<list ordered marker=lower-roman>\n${items}</list>\n`,
    'reversed':              `<list ordered reversed>\n${items}</list>\n`,
    'everything':            `<list ordered marker=lower-roman start=3 reversed>\n${items}</list>\n`,
    'two bullet lists':      `<list>\n${items}</list>\n\n<list>\n<li> three\n</list>\n`,
    'two ordered lists':     `<list ordered>\n${items}</list>\n\n<list ordered>\n<li> three\n</list>\n`,
    'three bullet lists':    `<list>\n${items}</list>\n\n<list>\n<li> three\n</list>\n\n<list>\n<li> four\n</list>\n`,
    'ordered then bullets':  `<list ordered>\n${items}</list>\n\n<list>\n<li> three\n</list>\n`,
    'lists in a tag':        `<aside>\n<list>\n${items}</list>\n\n<list>\n<li> three\n</list>\n</aside>\n`,
    'nested, both plain':                 nested('', '<list>\n<li> inner a\n<li> inner b\n</list>\n'),
    'plain nested in a marker list':      nested(' marker=square', '<list>\n<li> inner a\n<li> inner b\n</list>\n'),
    'marker list nested in a plain list': nested('', '<list marker=square>\n<li> inner a\n<li> inner b\n</list>\n'),
    'two nested lists in one item':       nested('', '<list>\n<li> inner a\n</list>\n<list>\n<li> inner b\n</list>\n'),
    'two nested lists in a marker list':  nested(' marker=square', '<list>\n<li> inner a\n</list>\n<list>\n<li> inner b\n</list>\n'),
    'three levels in a marker list':      nested(' marker=square', '<list>\n<li> inner a\n<list ordered>\n<li> deep\n</list>\n</list>\n'),
    'nested in an ordered list':          nested(' ordered', '<list>\n<li> inner a\n<li> inner b\n</list>\n'),
    'nested in an ordered list from 10':  nested(' ordered start=10', '<list>\n<li> inner a\n<li> inner b\n</list>\n'),
    'reversed nested in an ordered list': nested(' ordered', '<list ordered reversed>\n<li> inner a\n<li> inner b\n</list>\n'),
    'a second paragraph in an item':      nested('', '\nmore of one\n'),
    'a second paragraph, ordered':        nested(' ordered', '\nmore of one\n'),
    'a tag in an ordered item':           nested(' ordered', '\n<aside>\nAlpha.\n\nBravo.\n</aside>\n'),
  };
  for (const [name, source] of Object.entries(sources)) {
    const before = signature(liftToCanonicalMdast(source));
    assert.ok(before.length > 0, `the source holds a list (${name}): the check reads the list tag`);
    for (const target of TARGETS) {
      const written = serializeCanonical(liftToCanonicalMdast(source), { target });
      assert.deepStrictEqual(signature(liftToCanonicalMdast(written)), before, `lists (${name}) read back the same after serializing to ${target}: ${JSON.stringify(written)}`);
    }
  }

  // "Next to" means next to in the output: a node that writes nothing between two lists
  // does not keep them apart. (No parser output holds an empty paragraph; a built tree can.)
  const list = (value) => makeTag('list', [makeTag('li', [{ type: 'paragraph', children: [{ type: 'text', value }] }])]);
  const tree = { type: 'root', children: [list('one'), { type: 'paragraph', children: [] }, list('two')] };
  for (const target of TARGETS) {
    const written = serializeCanonical(tree, { target });
    assert.strictEqual(signature(liftToCanonicalMdast(written)).length, 2, `two lists with a node that writes nothing between them stay two lists (target ${target}): ${JSON.stringify(written)}`);
  }
  return Object.keys(sources).length;
}

// ── Angle brackets and pipes in text, inside tag content ─────────────────────────────────
//
// Text that holds `<`, `>` or `|` must read back as the same text wherever it sits: in pipe
// content, in nested tags, in a title (named, sigil and markdown forms), in a list item.
// (A `|` in a section title reads back since an escaped pipe is never the attribute
// separator, #482.)
function bracketsAndPipesInTextSurvive() {
  const text = (tree) => [...nodesOf(tree)].filter((node) => node.type === 'text').map((node) => node.value).join('');
  const brackets = 'the tag &lt;aside&gt; holds 1 &lt; 2 &gt; 0';
  const prose = `${brackets} and a \\| b`;
  const sources = [
    `Alpha ${prose}.\n`,
    `<aside | Alpha ${prose}.>\n`,
    `<aside | Alpha <b | ${prose}> bravo.>\n`,
    `<aside>\nAlpha ${prose}.\n\nCharlie <i | ${prose}>.\n</aside>\n`,
    `<section | Title: ${prose}>\n\nBody.\n`,
    `<list>\n<li> ${prose}\n<li> two\n</list>\n`,
  ];
  for (const source of sources) {
    const before = text(liftToCanonicalMdast(source));
    assert.ok(before.includes('<aside>') && before.includes('2 > 0'), `${JSON.stringify(source)} parses to text holding the brackets (the premise of this test)`);
    for (const target of TARGETS) {
      const written = serializeCanonical(liftToCanonicalMdast(source), { target });
      assert.strictEqual(text(liftToCanonicalMdast(written)), before, `text holding < > | reads back the same after serializing to ${target}: ${JSON.stringify(written)}`);
    }
  }
  return sources.length;
}

// ── Text reads back wherever it stands (#479) ────────────────────────────────────────────
//
// A text that holds characters the parser reads as markup is written so that every reader at
// its position reads it back as the same text (lift-lower-round-trip.md "How text is
// written"; escape-rules-spec.md "Writing text back"). Each check is the law itself, as the
// round-trip guard states it (round-trip-law.js): the rendered document is the same, the
// written source is a fixed point, and no error node is added.

const PROBE_PATH = fileURLToPath(new URL('./fixtures/register-roundtrip/escaped-text.emd', import.meta.url));

function lawHolds(tree, rendered, target, label) {
  const broken = brokenLaws(tree, PROBE_PATH, target, rendered);
  assert.deepStrictEqual(broken, [], `${label} [${target}] reads back: ${JSON.stringify(serializeCanonical(tree, { target }))}`);
}
const sourceHolds = (source, target, label = JSON.stringify(source)) =>
  lawHolds(liftToCanonicalMdast(source), render(source, PROBE_PATH), target, label);
const treeHolds = (tree, target, label) => lawHolds(tree, renderTree(tree, PROBE_PATH), target, label);

// The inputs of #479 itself, as an author wrote them and as an importer builds them.
function theIssueInputsReadBack() {
  const sources = [
    'Alpha \\*bravo\\* charlie.\n',
    'Alpha \\_bravo\\_ and \\# and price \\$5 and \\$6.\n',
    // A tag's content is parsed as a document, so `1.` at its start is a list marker.
    'Before **1. Pick a theme — one config word.** after.\n',
  ];
  for (const source of sources) for (const target of TARGETS) sourceHolds(source, target);
  // An importer's text node (import --emd writes the canonical target).
  const imported = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Stars: *not emphasis*. Money: $5 and $6.' }] }] };
  treeHolds(imported, 'canonical', 'an imported text holding * and $');
  return sources.length + 1;
}

// One sample per position where the serializer writes text (the design note of #479, L1).
const POSITION_SAMPLES = {
  'a paragraph, mid-line':
    'Alpha \\*b\\* \\`c\\` \\$5 and \\$6 \\~d\\~ \\&amp; \\<b x> a\\^{2} b\\_{3} e\\_f.\n',
  'the start of a line':
    '\\# Not a heading.\n\n\\- Not a list.\n\n1\\. Not a list.\n\n\\> Not a quote.\n\nAlpha\n\\- not a list on the second line.\n',
  'tag content':
    'Alpha <b | \\*b\\*, 1 &lt; 2 &gt; 0, a \\| b, \\$5 and \\$6, C:\\\\dir, \\&amp;> omega.\n',
  'the start of tag content':
    'Alpha <b | 1\\. Pick> and <i | \\# x> omega.\n',
  // An escape in tag content is read once (#553): the escapes of prose hold there too.
  'escapes read once in tag content':
    'Alpha <b | \\_x\\_, x\\^{2}, a\\\\*b* and \\<b x\\> or 1 &lt; 2 &gt; 0> omega.\n',
  // `#>` ends a hash-sigil title; `>` is escaped in tag content.
  'a bracket in a sigil title':
    '<## a \\#\\> b and \\<i x\\> ##>\n\nBody.\n',
  'a hash-sigil title':
    '<## Title with \\*stars\\*, \\$5 and \\$6 ##>\n\nBody.\n',
  // A caption, a title and a name are content (#515, #850; escape-rules-spec.md, "Escapes in attributes"): text escaped
  // in such an attribute reads back, whether the writer writes it back as the attribute (a table's, carried beside its
  // rows) or as the child of its name (a figure's, a theorem's).
  'a caption attribute on a table':
    '<table md caption="\\*b\\* and \\$5 and \\$6, 1 &lt; 2 &gt; 0, a | b, \\"quoted\\"">\n| A |\n|---|\n| 1 |\n</table>\n',
  'a caption attribute on a figure':
    '<fig src=a.png caption="\\*b\\* and \\$5 and \\$6, a | b" />\n',
  'a name attribute on a theorem':
    '<theorem name="\\*b\\* and \\$5 and \\$6" | Body.>\n',
  'long-form content':
    '<aside>\n\\*b\\* and \\$5 and \\$6\n\n\\# Not a heading.\n</aside>\n',
  'an <li> line':
    '<list>\n<li> \\# Not a heading, \\*x\\* and \\$5 and \\$6.\n<li> Two.\n</list>\n',
  'a Markdown list item':
    '- \\# Not a heading, \\*x\\*.\n- \\[x] Not a task.\n',
  'inside a Markdown idiom':
    'Alpha **a \\*b\\* c** omega.\n',
  // `$` before a character the writer escapes anyway (review of #479).
  'a dollar before an escaped character':
    'In Perl \\$\\_ is the topic and \\$0 the script; <b | so is \\$\\* here>.\n',
  // Pipe content that holds blocks (#562): every block in it stands in tag content, and each
  // block's first text starts a line.
  'pipe content that holds blocks: two paragraphs':
    'Alpha <note | First, \\*b\\*, a \\> b, 1 \\< 2, a \\| b, C:\\\\dir, \\$5 and \\$6.\n\n\\# Not a heading, x \\> y, \\<i x\\>, a \\| b, C:\\\\dir, \\*c\\* and \\$7.> omega.\n',
  'pipe content that holds blocks: a paragraph and a list':
    'Alpha <note | First, \\*b\\*, a \\> b, 1 \\< 2, a \\| b, \\$5.\n\n- \\- Not a list, x \\> y, \\<i x\\>, a \\| b, C:\\\\dir, \\*c\\* and \\$6.\n- 1\\. Two \\> 2.> omega.\n',
};
function textReadsBackInEveryPosition() {
  for (const [label, source] of Object.entries(POSITION_SAMPLES)) for (const target of TARGETS) sourceHolds(source, target, label);
  // Positions only an importer's tree reaches: an mdast strong node (written as the same-line
  // long form `<b>…</b>`), and a text outside any paragraph. Neither is a shape the reader
  // makes, so the source reads back in the reader's shape (a `<b>` tag; a paragraph) and the
  // whole law is not theirs to hold: an import runs the gate before the serializer
  // (lift-lower-round-trip.md, the read-back law), and these samples skip it. Their text is.
  const texts = (tree) => [...nodesOf(tree)].filter((node) => node.type === 'text').map((node) => node.value).join('');
  const IMPORTER_SAMPLES = {
    'same-line long form': { type: 'root', children: [{ type: 'paragraph', children: [
      { type: 'text', value: 'a ' }, { type: 'strong', children: [{ type: 'text', value: '*x* and $5 and $6 and 1 < 2 > 0' }] }, { type: 'text', value: ' b' },
    ] }] },
    'stray top-level text': { type: 'root', children: [{ type: 'text', value: '# Not a heading and *x*' }] },
    // The finder scans a same-line long form for its closer (review of #479).
    'same-line long form holding its closer': { type: 'root', children: [{ type: 'paragraph', children: [
      { type: 'text', value: 'a ' }, { type: 'strong', children: [{ type: 'text', value: 'x</b>y' }] }, { type: 'text', value: ' c' },
    ] }] },
  };
  for (const [label, tree] of Object.entries(IMPORTER_SAMPLES)) {
    const written = serializeCanonical(tree, { target: 'canonical' });
    assert.strictEqual(texts(liftToCanonicalMdast(written)), texts(tree), `${label}: its text reads back: ${JSON.stringify(written)}`);
  }
  // A table cell: the importer's inline source, which the cell is read as, a document of its own.
  const cell = '1. *x* and $5 and $6 and 1 < 2 > 0';
  const written = inlineToCanonicalSource([{ type: 'text', value: cell }]);
  const read = liftToCanonicalMdast(written).children;
  assert.ok(read.length === 1 && read[0].type === 'paragraph' && read[0].children.length === 1 && read[0].children[0].value === cell,
    `a table cell's text reads back as itself: ${JSON.stringify(written)}`);
  return Object.keys(POSITION_SAMPLES).length + Object.keys(IMPORTER_SAMPLES).length + 1;
}

// A document with none of these characters is written exactly as before: the same bytes.
const PLAIN = 'Alpha bravo, charlie (delta) echo.\n\n<aside #note .wide | Foxtrot golf hotel.>\n\n<list>\n<li> India juliett.\n<li> Kilo lima.\n</list>\n\n<## Mike november ##>\n\nOscar <b | papa> quebec <i | romeo> sierra.\n';
const PLAIN_WRITTEN = {
  canonical: 'Alpha bravo, charlie (delta) echo.\n\n<aside #note .wide | Foxtrot golf hotel.>\n\n<list>\n<li> India juliett.\n<li> Kilo lima.\n</list>\n\n<sub-section | Mike november>\n\nOscar <b | papa> quebec <i | romeo> sierra.\n',
  shorthand: 'Alpha bravo, charlie (delta) echo.\n\n<aside #note .wide | Foxtrot golf hotel.>\n\n<list>\n<li> India juliett.\n<li> Kilo lima.\n</list>\n\n<## Mike november ##>\n\nOscar <b | papa> quebec <i | romeo> sierra.\n',
  markdown: 'Alpha bravo, charlie (delta) echo.\n\n<aside #note .wide | Foxtrot golf hotel.>\n\n- India juliett.\n- Kilo lima.\n\n## Mike november\n\nOscar **papa** quebec *romeo* sierra.\n',
};
function plainTextIsWrittenAsBefore() {
  assert.deepStrictEqual(Object.keys(PLAIN_WRITTEN), [...TARGETS], 'one expected output per target');
  for (const target of TARGETS) {
    assert.strictEqual(serializeCanonical(liftToCanonicalMdast(PLAIN), { target }), PLAIN_WRITTEN[target], `a document with no character to escape is written as before (${target})`);
  }
}

// A Markdown idiom is written only where it reads back as its node (lift-lower-round-trip.md,
// "A Markdown idiom is used only where it forms").
function markdownIdiomsOnlyWhereTheyForm() {
  const sources = {
    // A parse error is an error only in tag content; inside `**…**` it would be two characters.
    'a parse error in the content': 'Alpha <b | x \\z y> omega.\n\n<i | x \\z y>\n',
    // Punctuation inside, a letter outside: the run does not open or close.
    'a run that does not form': 'a<b | (x)>c and d<i | .y>e and f<s | z!>g.\n',
    // A closing `#` run ends an ATX heading.
    'a title ending in #': '## Item \\#\n\nBody.\n',
    // A heading's title is read by Markdown alone too.
    'a parse error in a title': '<sub-section | Title \\z here>\n\nBody.\n',
    // An unclosed `^{` is an error in prose too, and runs to the end of its line (review of #479).
    'a shortcut error in a title': '## a ^{ b\n\nBody.\n',
    'a shortcut error in an idiom': 'Alpha <b | a ^{ b> omega.\n',
    // A run of the same character beside or around a run joins it (review of #479).
    'adjacent idioms of one character': 'x <i | a><i | b>, <b | a><b | b> and <s | a><s | b> y.\n',
    'nested idioms of one character': 'x <b | <i | a>>, <i | <i | a>>, <s | <s | a>> and **a *b* c** y.\n',
    'a run beside an escaped marker': 'a **a*1*.* c\n',
    // A tag error is read in prose too: the idiom and the heading keep it, and are used.
    'a tag error in a title': '<sub-section | See <cite @k, pp. 1 - 3> here>\n\nBody.\n',
    'a tag error in an idiom': 'Alpha <b | See <cite @k, pp. 1 - 3> here> omega.\n',
  };
  for (const [label, source] of Object.entries(sources)) sourceHolds(source, 'markdown', label);
  return Object.keys(sources).length;
}

// #540: `format` on a <xref> is the author's, written back as written, whether the resolver
// accepts the value (number) or warns and prints the default text (numbr, a reserved name).
// The resolver never rewrites the authored node; the render half is in the enscribe package's
// xref-format-number.test.js.
function xrefFormatIsWrittenBack() {
  const values = ['number', 'default', 'numbr', 'name'];
  for (const value of values) {
    const source = `<display-math #eqn:x>a = b</display-math>\n\nEquation <xref @eqn:x format=${value}>.\n`;
    assert.strictEqual(findTag(liftToCanonicalMdast(source), 'xref')?.kwargs.format, value, `format=${value} parses into the <xref>'s kwargs (the premise of this test)`);
    for (const target of TARGETS) {
      const written = serializeCanonical(liftToCanonicalMdast(source), { target });
      assert.ok(written.includes(`<xref @eqn:x format=${value}>`), `<xref @eqn:x format=${value}> is written back as written by ${target}: ${JSON.stringify(written)}`);
      assert.strictEqual(findTag(liftToCanonicalMdast(written), 'xref')?.kwargs.format, value, `format=${value} reads back after serializing to ${target}`);
    }
  }
  return values.length;
}

export function run_tests() {
  const xrefFormats = xrefFormatIsWrittenBack();
  console.log(`PASS: #540 — <xref format=…> is written back as written, accepted or not (${xrefFormats} values × 3 targets)`);
  const checks = attributeFieldsSurviveEveryForm();
  console.log(`PASS: every tag-node attribute field survives every tag form (${checks} sample × form × target checks)`);
  flagKeptInKwargsSurvives();
  console.log('PASS: a flag the gate keeps in kwargs is written back as a flag');
  const valueChecks = attributeValuesReadBack();
  console.log(`PASS: attribute values read back as themselves, bare where the grammar reads them bare (${ALL_AWKWARD_VALUES.length} values × form × target = ${valueChecks} checks)`);
  const listItems = listItemsReadBack();
  console.log(`PASS: a bracketed-list positional reads back item for item, in every form (${listItems} items)`);
  citeInteriorsSurvive();
  console.log('PASS: a <cite> interior survives, parsed or importer-built');
  const kept = mathWithSettingsKeepsItsPlace();
  console.log(`PASS: a note keeps a math tag with settings, in every target (${kept} cases × 3 targets)`);
  const mathForms = mathSettingsNeverInASign();
  console.log(`PASS: a math tag's settings are never written in its sign (${mathForms} tags × 3 targets)`);
  const sigils = rawContentWithPipeSurvives();
  console.log(`PASS: raw content holding a | survives in every raw-content sigil (${sigils} sigils)`);
  aSignsSeparatorOnlyWhereNeeded();
  console.log('PASS: a sign\'s separator is written only where the reader would read its content\'s words as attributes');
  aLinksAddressIsItsFirstWord();
  console.log('PASS: lower writes a link\'s address as its first word where it reads back so; lift writes href=');
  unknownNodeTypesLeaveAMarker();
  console.log('PASS: a node type with no case leaves a visible marker (never dropped, never guessed at)');
  theMarkerIsHandedToTheCaller();
  console.log('PASS: each marker is handed to the caller with its node, wherever the node stands, and the same bytes are written');
  aListenerDoesNotOutliveItsCall();
  console.log('PASS: a listener is gone when its call ends, also when the call throws');
  aListenerMayCallBackIntoTheSerializer();
  console.log('PASS: a listener may call back into the serializer: the write in flight keeps its target and its listener (3 targets)');
  theRegisterSwapIsHandedToTheCaller();
  console.log('PASS: a register the document does not read is handed to the caller with what was written (3 strict modes × 3 targets)');
  contentHoldingABlockTakesTheLongForm();
  console.log('PASS: tag content that holds a block is written in the long form');
  contentOfTagsThatSitInALineIsPipeContent();
  console.log('PASS: content of tags that sit in a line is written as pipe content; content of block tags, one per line');
  const bare = aBareTagThatSitsInALineReadsBack();
  console.log(`PASS: a tag that sits in a line, in the multi-line long form, reads back (${bare} inputs × 3 targets)`);
  pipeContentInsideAParagraphHoldsBlocks();
  console.log('PASS: inside a paragraph, tag content that holds blocks is written as pipe content, and reads back');
  const rawHtml = contentHoldingRawHtmlTakesTheLongForm();
  console.log(`PASS: tag content that holds raw HTML is written in the long form, and reads back (${rawHtml} inputs × 3 targets)`);
  errorNodesKeepTheirSource();
  console.log('PASS: error nodes are written back as their source');
  everyTargetIsReadInEveryStrictMode();
  console.log('PASS: every target is written in a register the document reads (3 strict modes × 3 targets)');
  const lists = listsSurviveWhateverTheyCarry();
  console.log(`PASS: lists read back the same whatever arguments and neighbours they have (${lists} shapes × 3 targets)`);
  const places = bracketsAndPipesInTextSurvive();
  console.log(`PASS: text holding < > | reads back the same wherever it sits (${places} places × 3 targets)`);
  const issueInputs = theIssueInputsReadBack();
  console.log(`PASS: the inputs of #479 read back (${issueInputs} inputs)`);
  const positions = textReadsBackInEveryPosition();
  console.log(`PASS: escaped text reads back in every position the serializer writes text (${positions} positions)`);
  plainTextIsWrittenAsBefore();
  console.log('PASS: a document with no character to escape is written byte for byte as before (3 targets)');

  // ── A code block written as a fence, the Markdown target's idiom (#480), has a fence one backtick longer
  //    than the longest run of backticks that starts a line of its code, and never shorter than three (#641;
  //    escape-rules-spec.md, "Writing text back"): a run inside a line ends nothing and is not counted.
  //    The other targets write the sign; every target's text reads back as it was.
  {
    const code = 'A fence inside:\n\n```python\nprint(1)\n```\n````\nx = "`````" mid-line\n';
    const block = (value, language) => ({ type: 'root', children: [makeOpaqueTag('code-block', value, { contentHandler: 'code-block', positional: [language] })] });
    for (const target of TARGETS) {
      const written = serializeCanonical(block(code, 'markdown'), { target });
      if (target === 'markdown') assert.ok(written.startsWith('`````markdown\n') && written.trimEnd().endsWith('\n`````'), `${target}: the fence is one longer than the longest fence line of the code: ${JSON.stringify(written)}`);
      else assert.ok(written.startsWith('<``` markdown |\n'), `${target}: the sign, its code on the lines after it: ${JSON.stringify(written)}`);
      const back = [...nodesOf(liftToCanonicalMdast(written))].find((node) => node.tagname === 'code-block');
      assert.equal(back?.content, code, `${target}: the code reads back as it was`);
    }
    const plain = serializeCanonical(block('x = "````"\n', 'python'), { target: 'markdown' });
    assert.ok(plain.startsWith('```python\n'), `a block with no fence line keeps three backticks: ${JSON.stringify(plain)}`);
    console.log('PASS: a code block written as a fence has a fence longer than every fence line its code holds (#641, #480)');
  }

  // ── Raw content is written between delimiters it does not hold (#649; escape-rules-spec.md, "Writing
  //    text back"): a code block whose code holds its sigil's closer (```>) is written in the long form,
  //    which the parser reads raw; otherwise in the sigil. A tag goes to the tag form when it carries a
  //    class, as an imported cell does.
  {
    const block = (value) => ({ type: 'root', children: [{ ...makeTag('code-block', [], { classes: ['cell'], positional: ['r'] }), content: value, isOpaqueContent: true, contentHandler: 'code-block' }] });
    const holds = 'cat("```>")\ny <- 2\n';
    for (const target of TARGETS) {
      const written = serializeCanonical(block(holds), { target });
      assert.ok(/^<code-block [^>\n]*\.cell[^>\n]*>\n/.test(written) && written.trimEnd().endsWith('\n</code-block>'), `${target}: code holding the sigil's closer is written in the long form: ${JSON.stringify(written)}`);
      const back = findTag(liftToCanonicalMdast(written), 'code-block');
      assert.equal(back?.content, holds, `${target}: the code reads back as it was`);
    }
    const plain = serializeCanonical(block('x <- 1\n'));
    assert.ok(plain.startsWith('<``` '), `code that holds no closer stays in the sigil: ${JSON.stringify(plain)}`);
    const showsLongForm = serializeCanonical(block('x <- 1\n</code-block>\n'));
    assert.ok(showsLongForm.startsWith('<``` '), `code holding the long form's closer, and not the sigil's, stays in the sigil: ${JSON.stringify(showsLongForm)}`);
    console.log('PASS: a code block whose code holds its sigil\'s closer is written in the long form (#649)');
  }
  const forms = codeIsWrittenInTheRuledForm();
  console.log(`PASS: code its sigil does not hold is written in the long form (#488; ${forms} codes × 3 targets)`);
  const authored = rawTextAsAuthorsWriteItReadsBack();
  console.log(`PASS: code and mathematics read back in every notation and place an author writes them (${authored} inputs × 3 targets)`);
  const tried = codeReadsBackWhateverItHolds();
  console.log(`PASS: code reads back whatever it holds, or is said to have no source form (${tried} cases)`);
  onlyWhatNoFormHoldsIsMarked();
  console.log('PASS: a text no form holds is marked alone, and the tag around it is kept (3 cases × 3 targets)');
  aStrictDocumentIsGivenNoSigil();
  console.log('PASS: a document whose strict mode is canonical is given no sigil (3 targets)');
  const idioms = markdownIdiomsOnlyWhereTheyForm();
  console.log(`PASS: a Markdown idiom is written only where it forms (${idioms} cases)`);
}
