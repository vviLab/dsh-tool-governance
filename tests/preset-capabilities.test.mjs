/**
 * Unit tests for preset capability table loading, module matching, and
 * version consistency against an installed `dsh-claude-preset` package.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  extractCompositionModules,
  loadPresetCapabilities,
  resolvePresetCapability,
} from '../src/core/preset-capabilities.js';

test('loadPresetCapabilities loads shipped preset capability table and degrades on corrupt/future files', () => {
  const shipped = loadPresetCapabilities();
  assert.equal(shipped.schemaVersion, 1);
  assert.ok(Array.isArray(shipped.presets['claude-code']?.managedTools));
  assert.ok(shipped.presets['claude-code'].managedTools.includes('bash'));
  assert.equal(shipped.presets['claude-code'].slim, 'deny-managed');
  assert.equal(shipped.presets.liangshen?.promptSelfManaged, true);
  assert.equal(shipped.presets.liangshen?.recommendPassthrough, true);

  const dir = mkdtempSync(join(tmpdir(), 'tg-cap-'));
  try {
    const missing = loadPresetCapabilities(join(dir, 'missing.json'));
    assert.deepEqual(missing, { schemaVersion: 1, presets: {} });

    const brokenPath = join(dir, 'broken.json');
    writeFileSync(brokenPath, '{not json');
    assert.deepEqual(loadPresetCapabilities(brokenPath), { schemaVersion: 1, presets: {} });

    const futurePath = join(dir, 'future.json');
    writeFileSync(futurePath, JSON.stringify({ schemaVersion: 99, presets: { a: {} } }));
    assert.deepEqual(loadPresetCapabilities(futurePath), { schemaVersion: 1, presets: {} });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

test('shipped claude-code managedTools matches installed dsh-claude-preset builders when present', async t => {
  const candidate = join(homedir(), '.dsh', 'profiles', 'web', 'node_modules', 'dsh-claude-preset', 'tool-descriptions.js');
  if (!existsSync(candidate)) {
    t.skip('dsh-claude-preset is not installed in ~/.dsh/profiles/web');
    return;
  }
  const mod = await import(pathToFileURL(candidate).href);
  const expected = Object.keys(mod.TOOL_DESCRIPTION_BUILDERS ?? {}).sort();
  const table = loadPresetCapabilities();
  const actual = [...(table.presets['claude-code']?.managedTools ?? [])].sort();
  assert.deepEqual(actual, expected);
});
