import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  SCHEMA_VERSION,
  emptyPolicy,
  normalizePolicy,
  policyPath,
  presetPolicy,
  readPolicy,
  validatePresetBody,
  withPreset,
  writePolicy,
} from '../src/core/config.js';

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tg-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('normalizePolicy keeps a sparse, valid document', () => {
  const { policy, warnings, corrupt } = normalizePolicy({
    schemaVersion: 1,
    presets: {
      standard: { mode: 'governance', tools: { workflow: 'deferred', bash: 'disabled', read: 'resident' } },
      minimal: { mode: 'preset-only', keep: ['read', 'read', 'run_code'], keepPrefixes: ['maid_'] },
    },
  });
  assert.equal(corrupt, false);
  assert.deepEqual(warnings, []);
  assert.deepEqual(policy.presets.standard.tools, { workflow: 'deferred', bash: 'disabled' });
  assert.deepEqual(policy.presets.minimal.keep, ['read']);
  assert.deepEqual(policy.presets.minimal.keepPrefixes, ['maid_']);
});

test('normalizePolicy drops unknown states and modes with warnings', () => {
  const { policy, warnings } = normalizePolicy({
    schemaVersion: 1,
    presets: { standard: { mode: 'chaos', tools: { bash: 'sleepy' } } },
  });
  assert.equal(policy.presets.standard.mode, 'passthrough');
  assert.deepEqual(policy.presets.standard.tools, {});
  assert.equal(warnings.length, 2);
});

test('a newer schema version degrades to zero intervention without rewrite', () => {
  const { policy, corrupt, warnings } = normalizePolicy({ schemaVersion: 2, presets: { standard: { mode: 'governance' } } });
  assert.equal(corrupt, true);
  assert.deepEqual(policy, emptyPolicy());
  assert.match(warnings[0], /newer than supported/);
});

test('readPolicy treats a missing file as the empty policy', t => {
  const result = readPolicy(join(tempDir(t), 'missing.json'));
  assert.equal(result.exists, false);
  assert.equal(result.corrupt, false);
  assert.deepEqual(result.policy, emptyPolicy());
});

test('readPolicy keeps corrupt bytes intact and reports the problem', t => {
  const path = join(tempDir(t), 'tool-governance.json');
  writeFileSync(path, '{ not json');
  const result = readPolicy(path);
  assert.equal(result.corrupt, true);
  assert.equal(readFileSync(path, 'utf8'), '{ not json');
});

test('a __proto__ preset or tool key stays data and never pollutes prototypes', t => {
  const raw = JSON.parse('{"schemaVersion":1,"presets":{"__proto__":{"mode":"governance","tools":{"__proto__":"deferred","constructor":"disabled"}}}}');
  const { policy } = normalizePolicy(raw);
  assert.equal(Object.getPrototypeOf(policy.presets), Object.prototype);
  assert.equal(Object.hasOwn(policy.presets, '__proto__'), true);
  assert.equal(policy.presets.__proto__.mode, 'governance');
  assert.equal(Object.hasOwn(policy.presets.__proto__.tools, '__proto__'), true);
  assert.equal(policy.presets.__proto__.tools.__proto__, 'deferred');
  assert.equal(Object.hasOwn(policy.presets.__proto__.tools, 'constructor'), true);
  assert.equal(Object.prototype.mode, undefined);
  assert.equal({}.deferred, undefined);
  const path = join(tempDir(t), 'proto.json');
  writePolicy(path, policy);
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(parsed.presets.__proto__.tools.__proto__, 'deferred');
});

test('writePolicy writes atomically with schema and timestamp', t => {
  const path = join(tempDir(t), 'nested', 'tool-governance.json');
  writePolicy(path, { presets: { standard: { mode: 'governance', tools: { bash: 'deferred' }, keep: [], keepPrefixes: [] } } });
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(parsed.schemaVersion, SCHEMA_VERSION);
  assert.match(parsed.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(parsed.presets.standard.tools, { bash: 'deferred' });
  assert.equal(existsSync(`${path}.tmp.${process.pid}`), false);
});

test('policyPath prefers the profile directory and falls back to the profile name', () => {
  assert.equal(policyPath('/p/web', 'web', '/home'), '/p/web/tool-governance.json');
  assert.equal(policyPath(undefined, 'tui', '/home'), '/home/profiles/tui/tool-governance.json');
  assert.equal(policyPath(undefined, undefined, '/home'), '/home/profiles/web/tool-governance.json');
});

test('presetPolicy defaults to passthrough and withPreset keeps other presets', () => {
  const base = withPreset(emptyPolicy(), 'minimal', { mode: 'preset-only', tools: {}, keep: ['read'], keepPrefixes: [] });
  const next = withPreset(base, 'standard', { mode: 'governance', tools: {}, keep: [], keepPrefixes: [] });
  assert.equal(presetPolicy(next, 'minimal').mode, 'preset-only');
  assert.equal(presetPolicy(next, 'standard').mode, 'governance');
  assert.equal(presetPolicy(next, 'absent').mode, 'passthrough');
});

test('subagents normalizes to the two supported scopes and defaults to fork-only', () => {
  const { policy, warnings } = normalizePolicy({
    schemaVersion: 1,
    presets: {
      standard: { mode: 'governance', subagents: 'fork-only', tools: { workflow: 'deferred' } },
      'claude-code': { mode: 'governance', subagents: 'all' },
      legacy: { mode: 'governance' },
    },
  });
  assert.deepEqual(warnings, []);
  assert.equal(policy.presets.standard.subagents, 'fork-only');
  assert.equal(policy.presets['claude-code'].subagents, 'all');
  // An older file keeps the field absent; the default is applied at read time
  // so a save never invents it by itself.
  assert.equal(Object.hasOwn(policy.presets.legacy, 'subagents'), false);
  assert.equal(presetPolicy(policy, 'legacy').subagents, 'fork-only');
  assert.equal(presetPolicy(policy, 'standard').subagents, 'fork-only');
});

test('an unknown or removed subagents value is dropped with a warning and falls back to fork-only', () => {
  const { policy, warnings } = normalizePolicy({
    schemaVersion: 1,
    presets: {
      standard: { mode: 'governance', subagents: 'everyone' },
      legacy: { mode: 'governance', subagents: 'skip' },
    },
  });
  assert.equal(Object.hasOwn(policy.presets.standard, 'subagents'), false);
  assert.equal(Object.hasOwn(policy.presets.legacy, 'subagents'), false);
  assert.equal(presetPolicy(policy, 'standard').subagents, 'fork-only');
  assert.equal(presetPolicy(policy, 'legacy').subagents, 'fork-only');
  assert.match(warnings.join('\n'), /unknown subagents "everyone"/);
  assert.match(warnings.join('\n'), /legacy subagents "skip" was removed, fell back to fork-only/);
});

test('validatePresetBody rejects unknown or removed subagents values and accepts the two scopes', () => {
  for (const subagents of ['fork-only', 'all']) {
    assert.deepEqual(validatePresetBody({ mode: 'governance', subagents }), []);
  }
  for (const bad of ['skip', 'children']) {
    const problems = validatePresetBody({ mode: 'governance', subagents: bad });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /subagents must be one of/);
  }
  // Omitting the field stays valid.
  assert.deepEqual(validatePresetBody({ mode: 'governance' }), []);
});

test('package exports the locale meta and icon the host Plugin Manager reads', () => {
  // M7: Plugin Manager and Settings fill a plugin row from `<name>/locale/*.json`
  // (`meta.title`, `meta.description`) and `<name>/icon`. A root plugin without
  // these exports shows an untitled row with the generic icon.
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  assert.equal(pkg.exports['./icon'], './icon.svg');
  assert.equal(pkg.exports['./aux-slot'], './src/aux-slot.js');
  assert.equal(pkg.files.includes('locale/*.json'), true);
  assert.equal(pkg.files.includes('icon.svg'), true);
  assert.equal(pkg.peerDependenciesMeta['@deepseek-ai/schemastery'].optional, true);
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  assert.match(
    patch,
    /id: auxiliary-model-tool-governance-draft\n\s+name: dsh-tool-governance\/aux-slot/u,
    'the package patch inserts the drafting task preference row',
  );
  for (const locale of ['en', 'zh']) {
    const meta = JSON.parse(readFileSync(new URL(`../locale/${locale}.json`, import.meta.url), 'utf8')).meta;
    assert.equal(typeof meta.title, 'string');
    assert.ok(meta.title.length > 0);
    assert.equal(typeof meta.description, 'string');
    assert.ok(meta.description.length > 0);
  }
  const icon = readFileSync(new URL('../icon.svg', import.meta.url), 'utf8');
  assert.match(icon, /^<svg[^>]+viewBox="0 0 24 24"/u);
});

test('four-state TOOL_STATES accepts slim sparsely while preserving schemaVersion 1', () => {
  assert.deepEqual(validatePresetBody({ mode: 'governance', tools: { read_file: 'slim', job_list: 'deferred', legacy: 'disabled', keep_me: 'resident' } }), []);
  const { policy, warnings } = normalizePolicy({
    schemaVersion: SCHEMA_VERSION,
    presets: {
      standard: {
        mode: 'governance',
        tools: { read_file: 'slim', keep_me: 'resident', job_list: 'deferred', legacy: 'disabled' },
      },
    },
  });
  assert.deepEqual(warnings, []);
  assert.deepEqual(policy.presets.standard.tools, { read_file: 'slim', job_list: 'deferred', legacy: 'disabled' });
});

test('validatePresetBody and normalizePolicy reject empty tool names and protect prototype lookup', () => {
  const problems = validatePresetBody({ mode: 'governance', tools: { '': 'deferred', '   ': 'disabled' } });
  assert.ok(problems.length >= 2);
  const { policy, warnings } = normalizePolicy({
    schemaVersion: 1,
    presets: { standard: { mode: 'governance', tools: { '': 'deferred', bash: 'deferred' } } },
  });
  assert.deepEqual(policy.presets.standard.tools, { bash: 'deferred' });
  assert.ok(warnings.some(w => w.includes('empty tool name')));

  assert.equal(presetPolicy(emptyPolicy(), 'toString').mode, 'passthrough');
  const updated = withPreset(null, '__proto__', { mode: 'governance', tools: { bash: 'deferred' } });
  assert.equal(Object.hasOwn(updated.presets, '__proto__'), true);
  assert.equal(Object.prototype.mode, undefined);
});
