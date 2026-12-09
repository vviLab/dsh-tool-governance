import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  DRAFT_SCHEMA_VERSION,
  draftPath,
  normalizeRoute,
  readDraftRoute,
  writeDraftRoute,
} from '../src/core/draft.js';

function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), 'tool-governance-draft-'));
  return { dir, file: join(dir, 'tool-governance-draft.json') };
}

test('draftPath prefers the profile directory and falls back to the profile name', () => {
  assert.equal(draftPath('/profiles/web', 'web', '/home'), '/profiles/web/tool-governance-draft.json');
  assert.equal(draftPath(undefined, 'web', '/home'), '/home/profiles/web/tool-governance-draft.json');
  assert.equal(draftPath(undefined, undefined, '/home'), '/home/profiles/web/tool-governance-draft.json');
});

test('normalizeRoute trims a pair and rejects missing or malformed parts', () => {
  assert.deepEqual(normalizeRoute({ provider: ' deepseek ', model: ' deepseek-chat ' }), { provider: 'deepseek', model: 'deepseek-chat' });
  assert.deepEqual(normalizeRoute({ provider: 'openrouter', model: 'vendor/model-1.5' }), { provider: 'openrouter', model: 'vendor/model-1.5' });
  assert.equal(normalizeRoute(undefined), undefined);
  assert.equal(normalizeRoute({ provider: 'deepseek' }), undefined);
  assert.equal(normalizeRoute({ provider: '', model: 'x' }), undefined);
  assert.equal(normalizeRoute({ provider: 'deepseek', model: 'has space' }), undefined);
  assert.equal(normalizeRoute({ provider: 'deepseek', model: 'x'.repeat(201) }), undefined);
});

test('writeDraftRoute round trips and clearing removes the file', () => {
  const { dir, file } = tempFile();
  try {
    assert.deepEqual(writeDraftRoute(file, { provider: 'openai', model: 'gpt-5' }), {
      written: true,
      route: { provider: 'openai', model: 'gpt-5' },
      lengthTier: 'standard',
      language: 'source',
    });
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(saved.schemaVersion, DRAFT_SCHEMA_VERSION);
    assert.deepEqual(saved.route, { provider: 'openai', model: 'gpt-5' });
    assert.equal(saved.lengthTier, 'standard');
    assert.equal(saved.language, 'source');

    const read = readDraftRoute(file);
    assert.deepEqual(read.route, { provider: 'openai', model: 'gpt-5' });
    assert.equal(read.lengthTier, 'standard');
    assert.equal(read.language, 'source');
    assert.equal(read.exists, true);
    assert.equal(read.corrupt, false);

    assert.deepEqual(writeDraftRoute(file, null), { written: false, lengthTier: 'standard', language: 'source' });
    assert.equal(readDraftRoute(file).exists, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the length tier rides in the same file without disturbing the route', () => {
  const { dir, file } = tempFile();
  try {
    writeDraftRoute(file, { provider: 'openai', model: 'gpt-5' }, 'detailed');
    assert.equal(readDraftRoute(file).lengthTier, 'detailed');
    assert.deepEqual(readDraftRoute(file).route, { provider: 'openai', model: 'gpt-5' });

    // Resetting the model clears only the route: an explicitly chosen tier
    // survives a reset instead of silently reverting to the default.
    assert.deepEqual(writeDraftRoute(file, null, 'detailed'), { written: true, route: undefined, lengthTier: 'detailed', language: 'source' });
    const kept = readDraftRoute(file);
    assert.equal(kept.route, undefined);
    assert.equal(kept.lengthTier, 'detailed');
    assert.equal(kept.language, 'source');
    assert.equal(kept.exists, true);

    // A file holding only a tier is still valid.
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).route, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an unknown saved tier falls back to standard and leaves the bytes alone', () => {
  const { dir, file } = tempFile();
  try {
    writeFileSync(file, JSON.stringify({ schemaVersion: 1, route: { provider: 'a', model: 'b' } }));
    assert.equal(readDraftRoute(file).lengthTier, 'standard');

    writeFileSync(file, JSON.stringify({ schemaVersion: 1, lengthTier: 'verbose' }));
    const read = readDraftRoute(file);
    assert.equal(read.lengthTier, 'standard');
    assert.equal(read.warnings.length, 1);
    assert.equal(readFileSync(file, 'utf8'), JSON.stringify({ schemaVersion: 1, lengthTier: 'verbose' }));

    // A write with a bogus tier persists the default rather than the bogus id.
    assert.equal(writeDraftRoute(file, null, 'verbose').lengthTier, 'standard');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readDraftRoute degrades without rewriting broken bytes', () => {
  const { dir, file } = tempFile();
  try {
    writeFileSync(file, '{not json');
    const broken = readDraftRoute(file);
    assert.equal(broken.route, undefined);
    assert.equal(broken.corrupt, true);
    assert.equal(readFileSync(file, 'utf8'), '{not json');

    writeFileSync(file, JSON.stringify({ schemaVersion: 99, route: { provider: 'a', model: 'b' } }));
    const newer = readDraftRoute(file);
    assert.equal(newer.route, undefined);
    assert.equal(newer.corrupt, true);
    assert.equal(newer.warnings.length, 1);

    writeFileSync(file, JSON.stringify({ schemaVersion: 1, route: { provider: '', model: 'b' } }));
    const malformed = readDraftRoute(file);
    assert.equal(malformed.route, undefined);
    assert.equal(malformed.warnings.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('draft language persists independently, degrades unknown values safely, and clears on all-default', () => {
  const { dir, file } = tempFile();
  try {
    assert.deepEqual(writeDraftRoute(file, null, 'standard', 'en'), {
      written: true,
      route: undefined,
      lengthTier: 'standard',
      language: 'en',
    });
    assert.equal(readDraftRoute(file).language, 'en');

    // Changing model/tier preserves saved language.
    writeDraftRoute(file, { provider: 'deepseek', model: 'deepseek-chat' }, 'compact', 'en');
    const both = readDraftRoute(file);
    assert.equal(both.language, 'en');
    assert.equal(both.lengthTier, 'compact');
    assert.deepEqual(both.route, { provider: 'deepseek', model: 'deepseek-chat' });

    // Unknown language falls back to source with warning and does not overwrite file.
    const rawBad = JSON.stringify({ schemaVersion: 1, language: 'fr' });
    writeFileSync(file, rawBad);
    const badRead = readDraftRoute(file);
    assert.equal(badRead.language, 'source');
    assert.equal(badRead.warnings.length, 1);
    assert.equal(readFileSync(file, 'utf8'), rawBad);

    // Writing all defaults removes the file.
    assert.deepEqual(writeDraftRoute(file, null, 'standard', 'source'), {
      written: false,
      lengthTier: 'standard',
      language: 'source',
    });
    assert.equal(readDraftRoute(file).exists, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
