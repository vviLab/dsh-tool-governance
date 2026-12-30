/**
 * Unit tests for preset capability table loading, module matching, and
 * pure in-repo fixtures (zero coupling to host ~/.dsh installs).
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  extractCompositionModules,
  loadPresetCapabilities,
  resolvePresetCapability,
} from '../src/core/preset-capabilities.js';

test('loadPresetCapabilities loads shipped preset capability table and degrades on corrupt/future/invalid files', t => {
  const shipped = loadPresetCapabilities();
  assert.equal(shipped.schemaVersion, 1);
  assert.ok(Array.isArray(shipped.presets['claude-code']?.managedTools));
  assert.ok(shipped.presets['claude-code'].managedTools.includes('bash'));
  assert.equal(shipped.presets['claude-code'].slim, 'deny-managed');
  assert.equal(shipped.presets.liangshen?.promptSelfManaged, true);
  assert.equal(shipped.presets.liangshen?.recommendPassthrough, true);

  const dir = mkdtempSync(join(tmpdir(), 'tg-cap-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const missing = loadPresetCapabilities(join(dir, 'missing.json'));
  assert.deepEqual(missing, { schemaVersion: 1, presets: {} });

  const brokenPath = join(dir, 'broken.json');
  writeFileSync(brokenPath, '{not json');
  assert.deepEqual(loadPresetCapabilities(brokenPath), { schemaVersion: 1, presets: {} });

  const futurePath = join(dir, 'future.json');
  writeFileSync(futurePath, JSON.stringify({ schemaVersion: 99, presets: { a: {} } }));
  assert.deepEqual(loadPresetCapabilities(futurePath), { schemaVersion: 1, presets: {} });

  const invalidVersionPath = join(dir, 'invalid-version.json');
  writeFileSync(invalidVersionPath, JSON.stringify({ schemaVersion: 0, presets: { a: {} } }));
  assert.deepEqual(loadPresetCapabilities(invalidVersionPath), { schemaVersion: 1, presets: {} });

  const invalidSlimPath = join(dir, 'invalid-slim.json');
  writeFileSync(invalidSlimPath, JSON.stringify({
    schemaVersion: 1,
    presets: {
      demo: { matchModules: ['demo-mod'], managedTools: ['bash'], slim: 'bogus-value' },
      strict: { matchModules: ['strict-mod'], managedTools: [], slim: 'deny-all' },
    },
  }));
  const loaded = loadPresetCapabilities(invalidSlimPath);
  assert.equal(loaded.presets.demo.slim, 'allow');
  assert.equal(loaded.presets.strict.slim, 'deny-all');
});

test('extractCompositionModules and resolvePresetCapability match by module first, then presetId', () => {
  const table = loadPresetCapabilities();
  const rawCompositions = [
    { id: 'standard', modules: ['@deepseek-ai/dsh-tool-bash'] },
    { id: 'custom-claude', modules: ['dsh-claude-preset', '@deepseek-ai/dsh-tool-fs'] },
  ];
  const stdMods = extractCompositionModules(rawCompositions, 'standard');
  assert.deepEqual([...stdMods], ['@deepseek-ai/dsh-tool-bash']);
  assert.equal(resolvePresetCapability(table, { presetId: 'standard', modules: stdMods }).matched, false);

  const customMods = extractCompositionModules(rawCompositions, 'custom-claude');
  const resolved = resolvePresetCapability(table, { presetId: 'custom-claude', modules: customMods });
  assert.equal(resolved.matched, true);
  assert.equal(resolved.denySlimManaged, true);
  assert.equal(resolved.denySlimAll, false);
  assert.ok(resolved.managedTools.has('bash'));
  assert.ok(resolved.managedTools.has('subagent_fork'));

  const liangshen = resolvePresetCapability(table, { presetId: 'liangshen' });
  assert.equal(liangshen.matched, true);
  assert.equal(liangshen.promptSelfManaged, true);
  assert.equal(liangshen.recommendPassthrough, true);
});

test('extractCompositionModules isolates rows by presetId, skips disabled entries, handles empty modules arrays and cycles', () => {
  const cyclic = { id: 'cycle-preset', rows: [{ moduleName: 'mod-cycle', disabled: false }] };
  cyclic.self = cyclic;

  const raw = [
    {
      id: 'ops',
      modules: [],
      plugins: [{ name: 'mod-from-plugins' }, { name: 'mod-disabled', disabled: true }],
      rows: [
        { moduleName: 'mod-active', disabled: false },
        { moduleName: 'mod-disabled-row', disabled: true },
      ],
    },
    {
      id: 'other',
      rows: [{ moduleName: 'mod-other-preset' }],
    },
    cyclic,
  ];

  const opsMods = extractCompositionModules(raw, 'ops');
  assert.deepEqual([...opsMods].sort(), ['mod-active', 'mod-from-plugins']);

  const cycleMods = extractCompositionModules(raw, 'cycle-preset');
  assert.deepEqual([...cycleMods], ['mod-cycle']);
});

test('resolvePresetCapability enforces scoped module boundary matching and slim=deny-all', () => {
  const table = {
    schemaVersion: 1,
    presets: {
      claude: {
        modules: ['dsh-claude-preset'],
        managedTools: ['bash'],
        slim: 'deny-all',
        promptSelfManaged: false,
        recommendPassthrough: false,
      },
    },
  };

  // Exact match and scoped suffix `@org/dsh-claude-preset` match.
  const exact = resolvePresetCapability(table, { presetId: 'x', modules: ['dsh-claude-preset'] });
  assert.equal(exact.matched, true);
  assert.equal(exact.denySlimAll, true);
  assert.equal(exact.denySlimManaged, true);

  const scoped = resolvePresetCapability(table, { presetId: 'x', modules: ['@acme/dsh-claude-preset'] });
  assert.equal(scoped.matched, true);
  assert.equal(scoped.denySlimAll, true);

  // Substring collision `fake-dsh-claude-preset` must NOT match.
  const collision = resolvePresetCapability(table, { presetId: 'x', modules: ['fake-dsh-claude-preset'] });
  assert.equal(collision.matched, false);
});
