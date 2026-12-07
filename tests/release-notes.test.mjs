import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildReleaseNotes,
  extractChangelogSection,
  formatCommitFallback,
} from '../scripts/extract-release-notes.mjs';

const SAMPLE = `# 更新日志

## [v2.2.0] - 2026-12-07

### 修复

- 修复 PTC 模式治理失效。

## [v2.1.1] - 2026-12-07

### 修复

- 修复子代理污染。
`;

test('extractChangelogSection extracts exact version with or without leading v', () => {
  const a = extractChangelogSection(SAMPLE, '2.2.0');
  const b = extractChangelogSection(SAMPLE, 'v2.2.0');
  assert.equal(a, b);
  assert.match(a, /修复 PTC 模式治理失效/);
  assert.doesNotMatch(a, /修复子代理污染/);
  assert.equal(extractChangelogSection(SAMPLE, '9.9.9'), '');
});

test('formatCommitFallback groups conventional commit prefixes cleanly', () => {
  const text = formatCommitFallback([
    'feat: 新增精简常驻模式',
    'fix(ptc): 修复底层查询',
    'docs: 重构 README',
    'chore: 升版至 v2.2.0',
  ]);
  assert.match(text, /### 新增\n\n- 新增精简常驻模式/);
  assert.match(text, /### 修复\n\n- 修复底层查询/);
  assert.match(text, /### 文档\n\n- 重构 README/);
  assert.match(text, /### 其他变更\n\n- chore: 升版至 v2\.2\.0/);
});

test('buildReleaseNotes uses CHANGELOG section and appends Full Changelog link', () => {
  const notes = buildReleaseNotes({
    version: '2.2.0',
    latest: 'v2.1.1',
    repo: 'vviLab/dsh-tool-governance',
    changelogText: SAMPLE,
  });
  assert.match(notes, /修复 PTC 模式治理失效/);
  assert.match(notes, /\*\*Full Changelog\*\*: https:\/\/github\.com\/vviLab\/dsh-tool-governance\/compare\/v2\.1\.1\.\.\.v2\.2\.0$/);
});

test('buildReleaseNotes falls back to commit list when CHANGELOG misses the version', () => {
  const notes = buildReleaseNotes({
    version: '2.3.0',
    latest: 'v2.2.0',
    repo: 'vviLab/dsh-tool-governance',
    changelogText: SAMPLE,
    fallbackSubjects: ['fix: 补齐兜底逻辑', 'feat: 支持自动回退'],
  });
  assert.match(notes, /### 新增\n\n- 支持自动回退/);
  assert.match(notes, /### 修复\n\n- 补齐兜底逻辑/);
  assert.match(notes, /compare\/v2\.2\.0\.\.\.v2\.3\.0$/);
});
