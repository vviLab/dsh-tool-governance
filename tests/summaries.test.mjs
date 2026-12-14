import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  DEFAULT_LENGTH_TIER,
  LENGTH_TIERS,
  LENGTH_TIER_IDS,
  SUMMARY_MAX_LENGTH,
  SUMMARIES_SCHEMA_VERSION,
  codePointLength,
  isLengthTier,
  lengthTierList,
  normalizeSummary,
  readSummaries,
  resolveLengthTier,
  summaryDraftPrompt,
  summariesPath,
  truncateCodePoints,
  writeSummaries,
} from '../src/core/summaries.js';
import { summaryFor } from '../src/core/policy.js';

function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), 'tool-governance-summaries-'));
  return { dir, file: join(dir, 'tool-governance-summaries.json') };
}

test('summariesPath prefers the profile directory and falls back to the profile name', () => {
  assert.equal(summariesPath('/profiles/web', 'web', '/home'), '/profiles/web/tool-governance-summaries.json');
  assert.equal(summariesPath(undefined, 'web', '/home'), '/home/profiles/web/tool-governance-summaries.json');
  assert.equal(summariesPath(undefined, undefined, '/home'), '/home/profiles/web/tool-governance-summaries.json');
});

test('normalizeSummary collapses whitespace, drops control characters and trims', () => {
  assert.equal(normalizeSummary('  列出\n 后台\u0000任务  '), '列出 后台 任务');
  assert.equal(normalizeSummary(undefined), '');
  assert.equal(normalizeSummary(42), '');
});

test('a __proto__ tool name stays a data key in the override table', () => {
  const { dir, file } = tempFile();
  try {
    const entries = JSON.parse('{"__proto__":"原型键摘要"}');
    writeSummaries(file, entries);
    const read = readSummaries(file);
    assert.equal(Object.getPrototypeOf(read.entries), Object.prototype);
    assert.equal(Object.hasOwn(read.entries, '__proto__'), true);
    assert.equal(read.entries.__proto__, '原型键摘要');
    assert.equal(Object.prototype['原型键摘要'], undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeSummaries round trips and removes the file when the map is empty', () => {
  const { dir, file } = tempFile();
  try {
    const written = writeSummaries(file, { job_list: '  列出后台任务  ', 'bad name': 'x', empty: '   ' });
    assert.deepEqual(written, { written: true, count: 1, clusterCount: 0 });
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(saved.schemaVersion, SUMMARIES_SCHEMA_VERSION);
    assert.deepEqual(saved.entries, { job_list: '列出后台任务' });

    const read = readSummaries(file);
    assert.deepEqual(read.entries, { job_list: '列出后台任务' });
    assert.deepEqual(read.clusters, {});
    assert.equal(read.exists, true);
    assert.equal(read.corrupt, false);

    assert.deepEqual(writeSummaries(file, {}), { written: false, count: 0, clusterCount: 0 });
    assert.equal(readSummaries(file).exists, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeSummaries and readSummaries persist cluster hints with cap and graceful degradation', () => {
  const { dir, file } = tempFile();
  try {
    const longHint = '导'.repeat(100);
    const written = writeSummaries(file, {}, { 'mcp:github': longHint, 'bad cluster!': 'ignored' });
    assert.deepEqual(written, { written: true, count: 0, clusterCount: 1 });
    const read = readSummaries(file);
    assert.equal(read.corrupt, false);
    assert.deepEqual(read.entries, {});
    assert.equal(Array.from(read.clusters['mcp:github']).length, 80);

    // Invalid clusters field degrades gracefully while keeping valid entries.
    writeFileSync(file, JSON.stringify({ schemaVersion: 1, entries: { job_list: '列举任务' }, clusters: ['bad'] }));
    const degraded = readSummaries(file);
    assert.equal(degraded.corrupt, false);
    assert.deepEqual(degraded.entries, { job_list: '列举任务' });
    assert.deepEqual(degraded.clusters, {});
    assert.equal(degraded.warnings.length > 0, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('summaryDraftPrompt supports cluster-aware mode and optional cluster hints', () => {
  const plain = summaryDraftPrompt('standard');
  assert.match(plain, /omit subjects already implied by the cluster/);
  const withHints = summaryDraftPrompt('standard', { includeClusterHints: true });
  assert.match(withHints, /"clusters"/);
  assert.match(withHints, /"tools"/);
});

test('readSummaries degrades to an empty map without rewriting broken bytes', () => {
  const { dir, file } = tempFile();
  try {
    writeFileSync(file, '{not json');
    const broken = readSummaries(file);
    assert.deepEqual(broken.entries, {});
    assert.equal(broken.corrupt, true);
    assert.equal(readFileSync(file, 'utf8'), '{not json');

    writeFileSync(file, JSON.stringify({ schemaVersion: 99, entries: { job_list: 'x' } }));
    const newer = readSummaries(file);
    assert.deepEqual(newer.entries, {});
    assert.equal(newer.corrupt, true);
    assert.equal(newer.warnings.length, 1);

    writeFileSync(file, JSON.stringify({ schemaVersion: 1, entries: { 'bad name': 'x', job_list: 42, job_kill: '按 id 取消' } }));
    const mixed = readSummaries(file);
    assert.deepEqual(mixed.entries, { job_kill: '按 id 取消' });
    assert.equal(mixed.warnings.length >= 1, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeSummaries caps one summary at the length limit', () => {
  const { dir, file } = tempFile();
  try {
    writeSummaries(file, { job_list: 'x'.repeat(500) });
    assert.equal(readSummaries(file).entries.job_list.length, SUMMARY_MAX_LENGTH);
    // The cap counts code points: astral characters are not cut in half.
    writeSummaries(file, { job_list: '😀'.repeat(500) });
    const stored = readSummaries(file).entries.job_list;
    assert.equal(Array.from(stored).length, SUMMARY_MAX_LENGTH);
    assert.equal(stored.includes('\uFFFD'), false);
    assert.equal(codePointLength(stored), SUMMARY_MAX_LENGTH);
    assert.equal(truncateCodePoints('😀ab', 2), '😀a');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('summaryFor lets a local override win over the shipped table', () => {
  const entries = [{ name: 'job_list', prefix: 'List your background jobs', summary: '出厂摘要' }];
  const local = { job_list: '本地摘要' };
  assert.equal(summaryFor('job_list', 'List your background jobs (running and finished)', entries, local), '本地摘要');
  assert.equal(summaryFor('job_list', 'List your background jobs (running and finished)', entries, {}), '出厂摘要');
  assert.equal(summaryFor('job_list', 'List your background jobs (running and finished)', entries, { job_list: '' }), '出厂摘要');
  assert.equal(summaryFor('job_kill', 'Request cancellation.', entries, local).length > 0, true);
});

test('length tiers bound the prompt, the batch and the output budget', () => {
  assert.deepEqual(LENGTH_TIER_IDS, ['compact', 'standard', 'detailed']);
  assert.equal(DEFAULT_LENGTH_TIER, 'standard');
  assert.equal(isLengthTier('standard'), true);
  assert.equal(isLengthTier('verbose'), false);
  assert.equal(isLengthTier(undefined), false);

  // A longer tier must never keep the compact batching shape: the detailed
  // reply is roughly five times longer and would truncate into invalid JSON.
  assert.deepEqual(LENGTH_TIER_IDS.map(id => LENGTH_TIERS[id].batch), [24, 24, 12]);
  assert.deepEqual(LENGTH_TIER_IDS.map(id => LENGTH_TIERS[id].maxTokens), [1200, 1600, 3200]);
  assert.deepEqual(LENGTH_TIER_IDS.map(id => LENGTH_TIERS[id].descriptionChars), [600, 900, 1200]);
  for (const id of LENGTH_TIER_IDS) {
    const spec = LENGTH_TIERS[id];
    // A tier is a ceiling, never a floor: a tool with little to say stays short.
    assert.equal(spec.min, undefined);
    assert.ok(spec.max <= SUMMARY_MAX_LENGTH);
    assert.ok(spec.maxEn <= SUMMARY_MAX_LENGTH);
    // The cap is stated in the prompt, the only place the model learns it.
    assert.match(summaryDraftPrompt(id), new RegExp(`at most ${spec.maxEn} characters`));
    assert.match(summaryDraftPrompt(id, { language: 'zh' }), new RegExp(`不超过 ${spec.max} 个字`, 'u'));
  }
});

test('an unknown or missing tier resolves to standard with a warning', () => {
  assert.deepEqual(resolveLengthTier(undefined), { tier: 'standard' });
  assert.deepEqual(resolveLengthTier('compact'), { tier: 'compact' });
  const bogus = resolveLengthTier('verbose');
  assert.equal(bogus.tier, 'standard');
  assert.equal(typeof bogus.warning, 'string');
  // Unknown ids must not leak into the panel contract.
  assert.equal(lengthTierList().length, 3);
  assert.deepEqual(lengthTierList().map(spec => spec.id), ['compact', 'standard', 'detailed']);
  assert.equal(summaryDraftPrompt('verbose'), summaryDraftPrompt('standard'));
});

test('summaryDraftPrompt supports source/en/zh languages with token-aligned English tier caps', () => {
  for (const id of LENGTH_TIER_IDS) {
    const max = LENGTH_TIERS[id].max;
    const maxEn = LENGTH_TIERS[id].maxEn;
    assert.match(summaryDraftPrompt(id, { language: 'en' }), new RegExp(`concise English; at most ${maxEn} characters`));
    assert.match(summaryDraftPrompt(id, { language: 'source' }), new RegExp(`不超过 ${max} 个字`, 'u'));
    assert.match(summaryDraftPrompt(id, { language: 'source' }), /原始语言/);
    assert.match(summaryDraftPrompt(id, { language: 'zh' }), new RegExp(`规则：中文；不超过 ${max} 个字`, 'u'));
  }
  assert.match(summaryDraftPrompt('standard', { includeClusterHints: true, language: 'en' }), /short English usage hint/);
  assert.match(summaryDraftPrompt('standard', { includeClusterHints: true, language: 'source' }), /主导语言一致/);
});
