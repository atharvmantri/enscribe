import assert from 'node:assert/strict';
import { CONFIG_KWARGS } from '../../src/interpreter/lib/apparatus-allowlists.js';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { enscribeConfigDiscovery } from '../../src/interpreter/plugins/config-discovery.js';
import * as numberingModule from '../../src/interpreter/plugins/numbering.js';
import { buildEnscribePipeline } from '../../src/interpreter/index.js';
import { ENSCRIBE_CONFIG } from '../../src/core/file-data-keys.js';

export function run() {
  // --- no config nodes → empty registry ---
  {
    const tree = { type: 'root', children: [] };
    const file = { data: {} };
    enscribeConfigDiscovery()(tree, file);
    assert.ok(file.data.enscribeConfig instanceof Map, 'registry should be a Map');
    assert.equal(file.data.enscribeConfig.size, 0);
    console.log('PASS: config-discovery with no nodes → empty registry');
  }

  // --- config node → known settings extracted ---
  // Uses kwargs that are actually consumed by downstream plugins
  // (citation-style, number-equations, xref-prefix-*) so the
  // AUD-13 validation pass (post-2026-05-25) accepts them.
  {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'enscribeTag',
          tagname: 'config',
          kwargs: { 'citation-style': 'apa', 'xref-prefix-eqn': 'Eq.' },
          content: null,
        },
      ],
    };
    const file = { data: {} };
    enscribeConfigDiscovery()(tree, file);
    assert.equal(file.data.enscribeConfig.get('citation-style'), 'apa');
    assert.equal(file.data.enscribeConfig.get('xref-prefix-eqn'), 'Eq.');
    console.log('PASS: config-discovery extracts known kwargs from config node');
  }

  // --- later config overrides earlier ---
  {
    const tree = {
      type: 'root',
      children: [
        { type: 'enscribeTag', tagname: 'config', kwargs: { 'citation-style': 'chicago' }, content: null },
        { type: 'enscribeTag', tagname: 'config', kwargs: { 'citation-style': 'apa' }, content: null },
      ],
    };
    const file = { data: {} };
    enscribeConfigDiscovery()(tree, file);
    assert.equal(file.data.enscribeConfig.get('citation-style'), 'apa', 'later config should win');
    console.log('PASS: config-discovery later declarations override earlier');
  }

  // Note (2026-05-25, apparatus-tag reconciliation): kwarg validation and
  // unknown-kwarg / misuse-feedback warnings have moved to the
  // normalize-to-canonical gate (plugins/normalize-to-canonical.js's
  // liftConfigKwargs). The gate runs before this plugin, so by the time
  // config-discovery sees a <config> node, its kwargs are already validated
  // and unknown kwargs are already dropped. The validation tests live with
  // the gate (plugins/normalize-to-canonical.test.js); this file no longer
  // duplicates them.

  // --- PG-9: deeply-nested <config> is read by the recursive walk ---
  {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'enscribeTag',
          tagname: 'section',
          content: [
            {
              type: 'enscribeTag',
              tagname: 'config',
              kwargs: { 'xref-prefix-fig': 'Fig.' },
              content: null,
            },
          ],
        },
      ],
    };
    const file = { data: {} };
    enscribeConfigDiscovery()(tree, file);
    assert.equal(file.data.enscribeConfig.get('xref-prefix-fig'), 'Fig.',
      'nested <config> inside <section>.content is now discovered (PG-9 fix)');
    console.log('PASS: config-discovery recursively finds nested <config> blocks (PG-9)');
  }

  // --- tree is not mutated ---
  {
    const original = [{ type: 'paragraph', children: [] }];
    const tree = { type: 'root', children: original };
    enscribeConfigDiscovery()(tree, { data: {} });
    assert.strictEqual(tree.children, original, 'tree.children reference unchanged');
    console.log('PASS: config-discovery does not mutate the tree');
  }

  // --- non-config tags are ignored ---
  {
    const tree = {
      type: 'root',
      children: [
        { type: 'enscribeTag', tagname: 'meta', kwargs: { type: 'article' }, content: null },
        { type: 'enscribeTag', tagname: 'section', kwargs: {}, content: null },
      ],
    };
    const file = { data: {} };
    enscribeConfigDiscovery()(tree, file);
    assert.equal(file.data.enscribeConfig.size, 0);
    console.log('PASS: config-discovery ignores non-config tags');
  }

  // ── #401: value validation — a recognized key with an unusable value is a WARNED default ──
  {
    const mk = (kwargs) => ({
      type: 'root',
      children: [{ type: 'enscribeTag', tagname: 'config', kwargs, content: null }],
    });
    const runOn = (kwargs) => {
      const messages = [];
      const file = { data: {}, message: (reason, _node, origin) => messages.push({ reason, origin }) };
      enscribeConfigDiscovery()(mk(kwargs), file);
      return { messages, config: file.data.enscribeConfig };
    };

    // The misty middle: before #401 these silently became defaults; now each warns
    // (key, offending value, accepted set), and (#529) the value does not land in the map,
    // so every reader applies its default, as the warning says.
    const bad = runOn({ 'strict-mode': 'tue', 'toc-depth': 'three', 'number-sections': 'yes' });
    assert.equal(bad.messages.length, 3, 'one warning per bad value');
    assert.ok(bad.messages.every((m) => m.origin === 'config:invalid-value'), 'seam kind is config:invalid-value');
    const text = bad.messages.map((m) => m.reason).join('\n');
    assert.ok(text.includes('strict-mode="tue"') && text.includes('off, sigil, canonical'), 'names key, value, accepted enum');
    assert.ok(text.includes('toc-depth="three"') && text.includes('integer'), 'int spec named');
    assert.ok(text.includes('number-sections="yes"') && text.includes('true or false'), 'boolean spec named');
    assert.deepEqual(['strict-mode', 'toc-depth', 'number-sections'].filter((k) => bad.config.has(k)), [],
      'a warned value does not land in the map: it is no setting (#529)');

    // #529, for every yes/no setting (driven by CONFIG_KWARGS): a wrong word warns once and is no setting,
    // and like any later entry it replaces an earlier setting of the key, so the key is unset.
    for (const [key, e] of CONFIG_KWARGS) {
      if (e.type !== 'boolean') continue;
      const wrong = runOn({ [key]: 'yes' });
      assert.equal(wrong.messages.length, 1, `${key}=yes warns once`);
      assert.equal(wrong.config.has(key), false, `${key}=yes is no setting`);
      const messages = [];
      const file = { data: {}, message: (reason) => messages.push(reason) };
      enscribeConfigDiscovery()({ type: 'root', children: [
        { type: 'enscribeTag', tagname: 'config', kwargs: { [key]: 'false' }, content: null },
        { type: 'enscribeTag', tagname: 'config', kwargs: { [key]: 'yes' }, content: null },
      ] }, file);
      assert.equal(file.data.enscribeConfig.has(key), false, `${key}=false, then ${key}=yes: the later, warned word leaves the key unset`);
    }
    console.log('PASS: config-discovery (#529) — a warned value is no setting, for every yes/no setting and the valued ones');

    // Good values, free-valued keys, either-form specs, and wildcards warn nothing.
    const good = runOn({
      'strict-mode': 'sigil', 'toc-depth': '2', 'number-sections': 'true',
      'citation-style': 'apa', 'toc-title': 'Table of Contents',
      'toc-expand': 'all', 'note-position': 'margin', 'xref-prefix-eqn': 'Eq.',
      'theme-variant': 'dark', // #398: the document-tier variant default
    });
    assert.equal(good.messages.length, 0, 'acceptable values warn nothing');
    console.log('PASS: config-discovery (#401) — bad values warn with key/value/accepted; good values silent');

    // ── #836: the numbering keys take true or false; `labeled` is retired (driven by CONFIG_KEY) ──
    // `labeled` (#499), with its spelling `labelled`, is accepted and says nothing, and it is no
    // setting: it does not enter the map, so every reader, the docs page and the gear see none. A
    // near miss warns with the accepted values, which no longer name the word.
    const numberingKeys = Object.values(numberingModule.CONFIG_KEY ?? {});
    assert.ok(numberingKeys.length > 0, 'numbering.js exports CONFIG_KEY (the keys of the numbering ladder)');
    for (const key of numberingKeys) {
      assert.equal(CONFIG_KWARGS.get(key)?.type, 'boolean', `${key} stays a boolean key (the bare form keeps meaning true)`);
      for (const word of ['labeled', 'labelled']) {
        const retired = runOn({ [key]: word });
        assert.deepEqual(retired.messages, [], `${key}=${word}: accepted, no diagnostic`);
        assert.equal(retired.config.has(key), false, `${key}=${word} is no setting: it does not enter the map`);
      }
      assert.deepEqual([...runOn({ [key]: 'true' }).messages, ...runOn({ [key]: 'false' }).messages], [],
        `${key}: true and false are recognized`);
      const near = runOn({ [key]: 'label' });
      assert.deepEqual(near.messages.map((m) => m.reason), [
        `config: ${key}="label" is not a recognized value — expected true or false (or the bare flag form); the default applies`,
      ], `${key}=label warns once; the accepted values do not name the retired word`);
    }
    // The retired word belongs to the numbering keys: on another boolean it is an unknown word, warned (#529: and no setting).
    const others = ['toc', 'show-source', 'number-sections'].filter((k) => !numberingKeys.includes(k));
    const other = runOn(Object.fromEntries(others.map((k) => [k, 'labeled'])));
    assert.deepEqual(other.messages.map((m) => m.reason), others.map((k) =>
      `config: ${k}="labeled" is not a recognized value — expected true or false (or the bare flag form); the default applies`),
    'a boolean key outside the numbering ladder does not take `labeled`');
    assert.equal(other.config.has('toc'), false, 'toc=labeled is warned, and is no setting (#529), not retired');
    console.log(`PASS: config-discovery (#836) — on the ${numberingKeys.length} numbering keys \`labeled\` and \`labelled\` are accepted, silent, and no setting; other booleans warn`);
  }

  // ── #978: `default` is a theme <config theme> takes, as the theme option does ──────
  {
    const run1 = (src) => buildEnscribePipeline({}).processSync(src);
    const said = run1('<config theme=default />\n\nWords.\n').messages.map((m) => String(m.reason));
    assert.deepEqual(said.filter((m) => m.includes('theme')), [], '<config theme=default /> is no unknown theme');
    assert.equal(run1('<config theme=default />\n\nWords.\n').data[ENSCRIBE_CONFIG].get('theme'), 'default', 'and it is the setting: the theme is default');
    // A guard, true before #978 too: a warned value was already no setting, so the default applied all the same.
    assert.equal(String(run1('<config theme=tufte />\n\n<config theme=default />\n\nWords.\n')), String(run1('Words.\n')),
      'a later <config theme=default /> puts back the default theme');
    assert.notEqual(String(run1('<config theme=tufte />\n\nWords.\n')), String(run1('Words.\n')), 'tufte alone does change the page');
    console.log('PASS: config-discovery (#978) — default is a theme <config theme> takes');
  }

  // ── #401 guard: the theme spec cannot drift from the shipped themes ──────────
  // The words <config theme> takes are `default`, which injects nothing and has no file, and the shipped themes,
  // read from KNOWN_THEMES (assets/theme-css.js, #978); this holds that list to the themes/ directory.
  {
    const themesDir = join(dirname(fileURLToPath(import.meta.url)), '../../src/interpreter/assets/themes');
    const shipped = readdirSync(themesDir).filter((f) => f.endsWith('.css')).map((f) => f.replace(/\.css$/, '')).sort();
    const spec = [...(CONFIG_KWARGS.get('theme')?.accepts?.enum ?? [])].sort();
    assert.deepEqual(spec, ['default', ...shipped].sort(), 'the theme value spec is default and the shipped themes/ directory');
    console.log('PASS: config-discovery (#401) — theme spec ⇄ shipped themes equality guard');
  }
}
