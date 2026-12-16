// Guard (#239): CONFIG_OPTIONS_DOC (the human doc layer) stays in lockstep with CONFIG_KWARGS
// (the structured authority). The docs site's Rendering-guide grid generates from the doc layer,
// so a key added to the Map without a doc entry — or a doc entry that drifts in type / status —
// would ship a wrong or incomplete grid. This test fails on any of those.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_KWARGS } from '../../src/interpreter/lib/apparatus-allowlists.js';
import { buildDocumentTier } from '../../src/interpreter/assets/settings-panel.js';
import * as numberingModule from '../../src/interpreter/plugins/numbering.js';
import {
  CONFIG_OPTIONS_DOC, CONFIG_WILDCARD_DOC, CONFIG_FAMILIES,
} from '../../src/interpreter/lib/config-options-doc.js';
import * as configOptionsDoc from '../../src/interpreter/lib/config-options-doc.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function run() {
  const docByKey = new Map(CONFIG_OPTIONS_DOC.map((e) => [e.key, e]));

  // No duplicate doc keys.
  assert.equal(docByKey.size, CONFIG_OPTIONS_DOC.length, 'duplicate key in CONFIG_OPTIONS_DOC');

  // Every CONFIG_KWARGS key has a doc entry (no undocumented option).
  for (const key of CONFIG_KWARGS.keys()) {
    assert.ok(
      docByKey.has(key),
      `CONFIG_KWARGS key '${key}' has no CONFIG_OPTIONS_DOC entry — document it (it would be missing from the Rendering-guide grid).`,
    );
  }

  // Every doc entry maps to a real key (no orphan), with matching type and reserved/status.
  for (const e of CONFIG_OPTIONS_DOC) {
    const spec = CONFIG_KWARGS.get(e.key);
    assert.ok(spec, `CONFIG_OPTIONS_DOC entry '${e.key}' is not a CONFIG_KWARGS key (orphan doc entry).`);
    assert.equal(e.type, spec.type, `'${e.key}': doc type '${e.type}' != CONFIG_KWARGS type '${spec.type}'.`);
    assert.equal(
      Boolean(e.reserved), spec.status === 'reserved',
      `'${e.key}': doc reserved=${Boolean(e.reserved)} but CONFIG_KWARGS status='${spec.status}' — keep them in sync.`,
    );
    assert.ok(CONFIG_FAMILIES.includes(e.family), `'${e.key}': unknown family '${e.family}'.`);
  }

  // #445: the gear metadata's shape — the settings-gear document tier generates its controls from
  // `gear` fields, so a malformed entry would ship a broken control. Rules: a label always; options
  // only (and always) on valued keys; optionLabels only for offered options; never on a reserved key
  // (nothing reads it); and only on scope 'all' — the tier renders only where the edited buffer
  // carries the <config> it rewrites (an article surface), so a gear on a book-only/website-only key
  // would mint a control with no surface (the unseen-master exclusion, notes/specs/settings.md).
  // When a master-<config> affordance lands, THIS assertion is the deliberate gate to widen.
  let gearCount = 0;
  for (const e of CONFIG_OPTIONS_DOC) {
    if (!e.gear) continue;
    gearCount += 1;
    assert.ok(typeof e.gear.label === 'string' && e.gear.label.length > 0,
      `'${e.key}': a gear entry needs a non-empty label.`);
    assert.ok(!e.reserved, `'${e.key}': a reserved key (no consumer) must not carry a gear control.`);
    assert.equal(e.scope, 'all',
      `'${e.key}': gear controls are limited to scope 'all' — the tier renders only on article edit surfaces (unseen-master exclusion).`);
    if (e.type === 'boolean') {
      assert.ok(!e.gear.options, `'${e.key}': a boolean gear derives Default/On/Off — no options list.`);
    } else {
      assert.ok(Array.isArray(e.gear.options) && e.gear.options.length > 0 &&
        e.gear.options.every((v) => typeof v === 'string' && v.length > 0),
        `'${e.key}': a valued gear needs a non-empty string options list.`);
      for (const v of Object.keys(e.gear.optionLabels ?? {})) {
        assert.ok(e.gear.options.includes(v), `'${e.key}': optionLabels['${v}'] labels an option that is not offered.`);
      }
    }
  }
  assert.ok(gearCount > 0, 'at least one gear control exists (the #445 tier is not empty).');

  // The ref-prefix-* wildcard is documented once, as a pattern (it is not a fixed key).
  assert.ok(
    CONFIG_WILDCARD_DOC && /^ref-prefix-/.test(CONFIG_WILDCARD_DOC.pattern),
    'CONFIG_WILDCARD_DOC must document the ref-prefix-* wildcard pattern.',
  );
  assert.ok(
    !docByKey.has(CONFIG_WILDCARD_DOC.pattern),
    'the ref-prefix-* wildcard must be documented as a pattern, not a fixed CONFIG_OPTIONS_DOC key.',
  );
  // The wildcard's family must be a real family — buildConfigOptionsEmd only emits the wildcard row when
  // its family matches a CONFIG_FAMILIES entry, so an unknown family drops it silently from the grid.
  assert.ok(
    CONFIG_FAMILIES.includes(CONFIG_WILDCARD_DOC.family),
    `the ref-prefix-* wildcard has unknown family '${CONFIG_WILDCARD_DOC.family}' — it would be dropped from the grid.`,
  );

  console.log(`PASS: config-options-doc — ${CONFIG_OPTIONS_DOC.length} options in lockstep with CONFIG_KWARGS + the ref-prefix-* pattern`);

  // ── #499: a boolean key's accepted words reach the docs page and the gear from its declaration ──
  // A boolean key accepts true, false, and any word its CONFIG_KWARGS entry admits (the
  // numbering keys' `labeled`). Both surfaces derive that list from the declaration — no key
  // name and no word is typed into the generator or the panel — so the expected values below
  // are derived the same way, plus one check per numbering key (driven by CONFIG_KEY) that the
  // word is actually there.
  const numberingKeys = Object.values(numberingModule.CONFIG_KEY ?? {});
  assert.ok(numberingKeys.length > 0, 'numbering.js exports CONFIG_KEY');
  const acceptedOf = (key) => ['true', 'false', ...(CONFIG_KWARGS.get(key).accepts?.enum ?? [])];
  const booleanDocs = CONFIG_OPTIONS_DOC.filter((e) => e.type === 'boolean' && !e.reserved);

  // The generated config-options page (committed; docs:check keeps it equal to the generator's output).
  {
    const page = readFileSync(join(__dirname, '../../../../docs-source/authoring_guide/config-options.emd'), 'utf8');
    const cellOf = (key) => (page.match(new RegExp(`^\\| \`${key}\` \\| ([^|]*(?:\\\\\\|[^|]*)*) \\|`, 'm')) ?? [])[1];
    for (const e of booleanDocs) {
      assert.equal(cellOf(e.key), acceptedOf(e.key).join(' \\| '),
        `config-options page: the values cell of '${e.key}' lists what its declaration accepts`);
    }
    for (const key of numberingKeys) {
      assert.equal(cellOf(key), 'true \\| false \\| labeled', `config-options page: '${key}' lists labeled`);
    }
    // #499, the ruling on Q1 ("Accept standard spellings"): a declared spelling is not a second
    // value, so it is in no values cell; the page says ONCE that it is read, in a note generated
    // from the declarations (configValueSpellings) — never typed.
    const spellings = configOptionsDoc.configValueSpellings?.() ?? [];
    assert.ok(spellings.some(([spelling, word]) => spelling === 'labelled' && word === 'labeled'),
      'config-options-doc exposes the declared spellings, labelled → labeled among them');
    const notes = page.split('\n').filter((l) => /standard spelling/i.test(l));
    assert.equal(notes.length, 1, 'the page says once that standard spellings are read');
    for (const [spelling, word] of spellings) {
      assert.ok(notes[0].includes(`\`${spelling}\``) && notes[0].includes(`\`${word}\``),
        `the spelling note names \`${spelling}\` and the value it is read as, \`${word}\``);
      assert.ok(!page.split('\n').some((l) => l.startsWith('| ') && l.includes(spelling)),
        `\`${spelling}\` is in no table row (a spelling is not a second value)`);
    }
  }

  // The settings gear's document tier: a boolean row offers Default, then every accepted value.
  {
    const panel = buildDocumentTier();
    const optionsOf = (key) => {
      const sel = (panel.match(new RegExp(`<select[^>]*data-doc="${key}"[^>]*>([\\s\\S]*?)</select>`)) ?? [])[1];
      return sel == null ? null : [...sel.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
    };
    for (const e of booleanDocs.filter((d) => d.gear)) {
      assert.deepEqual(optionsOf(e.key), ['', ...acceptedOf(e.key)],
        `gear: the '${e.key}' row offers Default plus what its declaration accepts`);
    }
    for (const key of numberingKeys) {
      assert.ok(optionsOf(key)?.includes('labeled'), `gear: the '${key}' row offers labeled`);
    }
  }
  console.log(`PASS: config-options-doc (#499) — a boolean key's accepted words reach the docs page and the gear (${numberingKeys.length} numbering keys offer labeled)`);
}
