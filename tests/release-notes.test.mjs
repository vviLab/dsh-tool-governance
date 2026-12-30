import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  buildReleaseNotes,
  extractChangelogSection,
  formatCommitFallback,
  parseArgs,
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

test('extractChangelogSection ignores ## headings inside fenced code blocks and matches Full Changelog heading accurately', () => {
  const md = [
    '# Changelog',
    '',
    '## [v3.4.0] - 2026-12-30',
    '',
    'Mentions Full Changelog in prose without being a link line.',
    '',
    '```markdown',
    '## On-Demand Tool Catalog',
    '- example inside fence',
    '```',
    '',
    '- Trailing bullet after fence.',
    '',
    '## [v3.3.1] - 2026-12-28',
    '- Old entry.',
  ].join('\n');

  const section = extractChangelogSection(md, '3.4.0');
  assert.match(section, /## On-Demand Tool Catalog/);
  assert.match(section, /Trailing bullet after fence/);
  assert.doesNotMatch(section, /Old entry/);

  const notes = buildReleaseNotes({
    version: '3.4.0',
    latest: 'v3.3.1',
    repo: 'vviLab/dsh-tool-governance',
    changelogText: md,
  });
  assert.match(notes, /\*\*Full Changelog\*\*: https:\/\/github\.com\/vviLab\/dsh-tool-governance\/compare\/v3\.3\.1\.\.\.v3\.4\.0$/);
});

test('parseArgs validates flags, = syntax, missing values, unknown flags and git log fallback', t => {
  assert.deepEqual(parseArgs(['--version=3.4.0', '--latest', 'v3.3.1', '--repo=a/b', '--changelog=C.md']), {
    version: '3.4.0',
    latest: 'v3.3.1',
    repo: 'a/b',
    changelogPath: 'C.md',
  });
  assert.throws(() => parseArgs(['--version']), /missing value for --version/);
  assert.throws(() => parseArgs(['--version=--repo']), /missing value for --version/);
  assert.throws(() => parseArgs(['--unknown']), /unknown argument --unknown/);
  assert.throws(() => parseArgs(['--', 'extra']), /unknown argument extra/);

  // Real temp git repository exercises the git log fallback path.
  const dir = mkdtempSync(join(tmpdir(), 'tg-relnotes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  writeFileSync(join(dir, 'a.txt'), '1');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'feat: initial release note commit'], { cwd: dir, stdio: 'ignore' });

  const notes = buildReleaseNotes({
    version: '0.1.0',
    changelogText: '',
    cwd: dir,
  });
  assert.match(notes, /### 新增\n\n- initial release note commit/);
});
