// Guard (#239): CONFIG_OPTIONS_DOC (the human doc layer) stays in lockstep with CONFIG_KWARGS
// (the structured authority). The docs site's Rendering-guide grid generates from the doc layer,
// so a key added to the Map without a doc entry — or a doc entry that drifts in type / status —
// would ship a wrong or incomplete grid. This test fails on any of those.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_KWARGS, validateConfigValue } from '../../src/interpreter/lib/apparatus-allowlists.js';
import { buildDocumentTier } from '../../src/interpreter/assets/settings-panel.js';
import * as numberingModule from '../../src/interpreter/plugins/numbering.js';
import {
  CONFIG_OPTIONS_DOC, CONFIG_WILDCARD_DOC, CONFIG_FAMILIES,
} from '../../src/interpreter/lib/config-options-doc.js';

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

  // The xref-prefix-* wildcard is documented once, as a pattern (it is not a fixed key).
  assert.ok(
    CONFIG_WILDCARD_DOC && /^xref-prefix-/.test(CONFIG_WILDCARD_DOC.pattern),
    'CONFIG_WILDCARD_DOC must document the xref-prefix-* wildcard pattern.',
  );
  assert.ok(
    !docByKey.has(CONFIG_WILDCARD_DOC.pattern),
    'the xref-prefix-* wildcard must be documented as a pattern, not a fixed CONFIG_OPTIONS_DOC key.',
  );
  // The wildcard's family must be a real family — buildConfigOptionsEmd only emits the wildcard row when
  // its family matches a CONFIG_FAMILIES entry, so an unknown family drops it silently from the grid.
  assert.ok(
    CONFIG_FAMILIES.includes(CONFIG_WILDCARD_DOC.family),
    `the xref-prefix-* wildcard has unknown family '${CONFIG_WILDCARD_DOC.family}' — it would be dropped from the grid.`,
  );

  console.log(`PASS: config-options-doc — ${CONFIG_OPTIONS_DOC.length} options in lockstep with CONFIG_KWARGS + the xref-prefix-* pattern`);

  // ── #836: a boolean key takes true or false, on the docs page and in the gear ──────────────────
  // The numbering keys' `labeled` (#499) is retired: accepted and no setting, so neither surface
  // offers or names it (the docs stop teaching it). Driven by CONFIG_KEY.
  const numberingKeys = Object.values(numberingModule.CONFIG_KEY ?? {});
  assert.ok(numberingKeys.length > 0, 'numbering.js exports CONFIG_KEY');
  const booleanDocs = CONFIG_OPTIONS_DOC.filter((e) => e.type === 'boolean' && !e.reserved);

  // The generated config-options page (committed; docs:check keeps it equal to the generator's output).
  {
    const page = readFileSync(join(__dirname, '../../../../docs-source/authoring_guide/config-options.emd'), 'utf8');
    const cellOf = (key) => (page.match(new RegExp(`^\\| \`${key}\` \\| ([^|]*(?:\\\\\\|[^|]*)*) \\|`, 'm')) ?? [])[1];
    for (const e of booleanDocs) {
      assert.equal(cellOf(e.key), 'true \\| false', `config-options page: the values cell of '${e.key}' is true | false`);
    }
    assert.ok(!/\blabell?ed\b/.test(page), 'config-options page: the retired word is named nowhere');
  }

  // The settings gear's document tier: a boolean row offers Default, On and Off.
  {
    const panel = buildDocumentTier();
    const optionsOf = (key) => {
      const sel = (panel.match(new RegExp(`<select[^>]*data-doc="${key}"[^>]*>([\\s\\S]*?)</select>`)) ?? [])[1];
      return sel == null ? null : [...sel.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
    };
    for (const e of booleanDocs.filter((d) => d.gear)) {
      assert.deepEqual(optionsOf(e.key), ['', 'true', 'false'], `gear: the '${e.key}' row offers Default, On and Off`);
    }
    assert.ok(numberingKeys.every((key) => optionsOf(key) != null), 'gear: every numbering key has a row');
  }
  console.log(`PASS: config-options-doc (#836) — a boolean key is true | false on the docs page and in the gear (${numberingKeys.length} numbering keys; labeled named nowhere)`);

  // #978: every word the page documents for a setting of a fixed set of words, its documented default, and each word
  // the gear offers for it, is one the check of <config> takes. `theme`'s documented default, `default`, was refused.
  {
    const refused = [];
    for (const e of CONFIG_OPTIONS_DOC) {
      if (e.type !== 'valued' || !CONFIG_KWARGS.get(e.key)?.accepts?.enum) continue;
      const words = [...String(e.values ?? '').split(' | '), String(e.default ?? ''), ...(e.gear?.options ?? [])]
        .map((w) => w.trim()).filter((w) => /^[a-z][a-z0-9-]*$/.test(w));
      for (const w of new Set(words)) if (validateConfigValue(e.key, w)) refused.push(`${e.key}=${w}`);
    }
    assert.deepEqual(refused, [], 'every documented word of a setting is one <config> takes');
    console.log('PASS: config-options-doc (#978) — every documented word of a setting of fixed words is one <config> takes');
  }
}
