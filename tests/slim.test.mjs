import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_SLIM_MAX_LENGTH,
  MAX_SLIM_MAX_LENGTH,
  MIN_SLIM_MAX_LENGTH,
  SLIM_SCHEMA_VERSION,
  hashSourceDescription,
  normalizeDescription,
  readSlimDescriptions,
  resolveSlimMaxLength,
  slimDraftPrompt,
  slimDraftTargetLength,
  slimEntryStatus,
  slimPath,
  slimShrinkPrompt,
  validateSlimDescription,
  writeSlimDescriptions,
} from '../src/core/slim.js';

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-tg-slim-'));
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('slimPath prefers profileDir and falls back to profileName or web', () => {
  assert.equal(slimPath('/p/web', 'web', '/home'), '/p/web/tool-governance-slim.json');
  assert.equal(slimPath(undefined, 'tui', '/home'), '/home/profiles/tui/tool-governance-slim.json');
  assert.equal(slimPath(undefined, undefined, '/home'), '/home/profiles/web/tool-governance-slim.json');
});

test('normalizeDescription cleans control chars and hashSourceDescription normalizes whitespace', () => {
  assert.equal(normalizeDescription('  line1\r\nline2\u0007  '), 'line1\nline2');
  const h1 = hashSourceDescription('Read   file\n\tcontents.');
  const h2 = hashSourceDescription('Read file contents.');
  const h3 = hashSourceDescription('Read file contents with new caveat.');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.match(h1, /^[0-9a-f]{64}$/);
});

test('resolveSlimMaxLength enforces [80, 1200] integer range and defaults to 400', () => {
  assert.deepEqual(resolveSlimMaxLength(undefined), { maxLength: DEFAULT_SLIM_MAX_LENGTH, valid: true });
  assert.deepEqual(resolveSlimMaxLength(MIN_SLIM_MAX_LENGTH), { maxLength: MIN_SLIM_MAX_LENGTH, valid: true });
  assert.deepEqual(resolveSlimMaxLength(MAX_SLIM_MAX_LENGTH), { maxLength: MAX_SLIM_MAX_LENGTH, valid: true });
  for (const bad of [79, 1201, 200.5, '400', NaN]) {
    const res = resolveSlimMaxLength(bad);
    assert.equal(res.valid, false);
    assert.equal(res.maxLength, DEFAULT_SLIM_MAX_LENGTH);
    assert.ok(res.warning);
  }
});

test('slimEntryStatus detects ready, stale and missing entries accurately', () => {
  const h = hashSourceDescription('Original long description');
  assert.equal(slimEntryStatus(undefined, h), 'missing');
  assert.equal(slimEntryStatus({ description: '  ', sourceHash: h }, h), 'missing');
  assert.equal(slimEntryStatus({ description: 'Slim text', sourceHash: '0'.repeat(64) }, h), 'stale');
  assert.equal(slimEntryStatus({ description: 'Slim text', sourceHash: 'bad' }, h), 'stale');
  assert.equal(slimEntryStatus({ description: 'Slim text', sourceHash: h }, h), 'ready');
});

test('writeSlimDescriptions and readSlimDescriptions round trip, protect __proto__, and clean up when default-empty', () => {
  const path = join(tempDir(), 'tool-governance-slim.json');
  const h = hashSourceDescription('Verbose original description');
  const entries = {};
  Object.defineProperty(entries, '__proto__', {
    value: { description: 'Safe proto entry', sourceHash: h },
    enumerable: true,
    configurable: true,
    writable: true,
  });
  entries.read_file = { description: '按路径分段读取文件', sourceHash: h };

  writeSlimDescriptions(path, { maxLength: 320, entries });
  const loaded = readSlimDescriptions(path);
  assert.equal(loaded.exists, true);
  assert.equal(loaded.corrupt, false);
  assert.equal(loaded.maxLength, 320);
  assert.deepEqual(loaded.warnings, []);
  assert.equal(loaded.entries.read_file.description, '按路径分段读取文件');
  assert.equal(loaded.entries.read_file.sourceHash, h);
  assert.equal(Object.hasOwn(loaded.entries, '__proto__'), true);
  assert.equal(loaded.entries['__proto__'].description, 'Safe proto entry');

  // Empty entries with non-default maxLength stays persisted.
  writeSlimDescriptions(path, { maxLength: 240, entries: {} });
  assert.equal(existsSync(path), true);
  assert.equal(readSlimDescriptions(path).maxLength, 240);

  // Empty entries with default maxLength removes the file cleanly.
  writeSlimDescriptions(path, { maxLength: DEFAULT_SLIM_MAX_LENGTH, entries: {} });
  assert.equal(existsSync(path), false);
});

test('readSlimDescriptions degrades corrupt or future schemaVersion files without overwriting', () => {
  const dir = tempDir();
  const badJson = join(dir, 'bad.json');
  writeFileSync(badJson, '{ broken json', 'utf8');
  const resBad = readSlimDescriptions(badJson);
  assert.equal(resBad.corrupt, true);
  assert.deepEqual(resBad.entries, {});
  assert.equal(readFileSync(badJson, 'utf8'), '{ broken json');

  const future = join(dir, 'future.json');
  const rawFuture = JSON.stringify({ schemaVersion: SLIM_SCHEMA_VERSION + 1, maxLength: 300, entries: {} });
  writeFileSync(future, rawFuture, 'utf8');
  const resFuture = readSlimDescriptions(future);
  assert.equal(resFuture.corrupt, true);
  assert.equal(readFileSync(future, 'utf8'), rawFuture);
});

test('validateSlimDescription, slimDraftPrompt, and slimShrinkPrompt honor code-point caps and language modes', () => {
  assert.equal(validateSlimDescription('', 100), 'slim description must not be empty');
  assert.equal(validateSlimDescription('😀'.repeat(80), 80), null);
  assert.match(validateSlimDescription('😀'.repeat(81), 80), /exceeds maxLength/);
  assert.equal(slimDraftTargetLength(400), 340);
  assert.equal(slimDraftTargetLength(250), 212);
  assert.match(slimDraftPrompt(250), /aim for at most 212 characters and NEVER exceed 250 characters/);
  assert.match(slimDraftPrompt(250, { language: 'source' }), /保持每条工具原文/);
  assert.match(slimDraftPrompt(250, { language: 'en' }), /aim for at most 212 characters and NEVER exceed 250 characters/);
  assert.match(slimDraftPrompt(250, { language: 'zh' }), /统一使用简洁中文/);
  assert.match(slimShrinkPrompt(250, { language: 'en' }), /strictly under 250 characters \(aim for <= 212 characters\)/);
  assert.match(slimShrinkPrompt(250, { language: 'zh' }), /严禁超过 250 个字符/);
  assert.match(slimShrinkPrompt(250, { language: 'source' }), /保持每条草稿的原始语言/);
});
