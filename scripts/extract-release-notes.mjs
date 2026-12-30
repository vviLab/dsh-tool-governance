#!/usr/bin/env node
/**
 * Extract release notes for a given version from CHANGELOG.md, falling back to
 * grouped git commit subjects when the version section is missing or empty.
 * @module scripts/extract-release-notes
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Extract the markdown body for `## [v<version>]` or `## [<version>]`,
 * ignoring `## ` lines inside fenced code blocks.
 * @param {string} markdown - full CHANGELOG.md contents.
 * @param {string} version - semver string with or without leading `v`.
 * @returns {string} trimmed section body, or empty string if not found.
 */
export function extractChangelogSection(markdown, version) {
  if (typeof markdown !== 'string' || typeof version !== 'string') return '';
  const clean = version.trim().replace(/^v/, '');
  if (clean.length === 0) return '';
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingRe = new RegExp(`^##\\s+\\[?v?${escaped}\\]?(?:\\s|$).*$`);
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let collecting = false;
  const collected = [];

  for (const line of lines) {
    const fenceMatch = /^(`{3,}|~{3,})/.exec(line.trimStart());
    if (fenceMatch !== null) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      if (collecting) collected.push(line);
      continue;
    }

    if (!inFence) {
      if (!collecting) {
        if (headingRe.test(line)) {
          collecting = true;
        }
        continue;
      }
      if (/^##\s+/.test(line)) break;
    }
    if (collecting) collected.push(line);
  }
  return collected.join('\n').trim();
}

/**
 * Group commit subjects into a readable fallback changelog when CHANGELOG.md
 * has no entry for the release version.
 * @param {string[]} subjects - git commit subject lines.
 * @returns {string} markdown fallback body.
 */
export function formatCommitFallback(subjects) {
  const buckets = {
    feat: [],
    fix: [],
    docs: [],
    other: [],
  };
  for (const raw of subjects ?? []) {
    const line = String(raw ?? '').trim();
    if (line.length === 0) continue;
    if (/^feat(?:\([^)]*\))?!?:\s*/i.test(line)) {
      buckets.feat.push(line.replace(/^feat(?:\([^)]*\))?!?:\s*/i, ''));
    } else if (/^fix(?:\([^)]*\))?!?:\s*/i.test(line)) {
      buckets.fix.push(line.replace(/^fix(?:\([^)]*\))?!?:\s*/i, ''));
    } else if (/^docs(?:\([^)]*\))?!?:\s*/i.test(line)) {
      buckets.docs.push(line.replace(/^docs(?:\([^)]*\))?!?:\s*/i, ''));
    } else {
      buckets.other.push(line);
    }
  }
  const sections = [];
  const pushSection = (title, items) => {
    if (items.length === 0) return;
    sections.push(`### ${title}\n\n${items.map(item => `- ${item}`).join('\n')}`);
  };
  pushSection('新增', buckets.feat);
  pushSection('修复', buckets.fix);
  pushSection('文档', buckets.docs);
  pushSection('其他变更', buckets.other);
  return sections.join('\n\n');
}

/**
 * Build final release notes from CHANGELOG.md (preferred) or git commits,
 * appending the Full Changelog compare link when `latest` and `repo` are given.
 * @param {object} options
 * @param {string} options.version - release version (with or without leading `v`).
 * @param {string} [options.latest] - previous release tag (e.g. `v2.1.1`).
 * @param {string} [options.repo] - GitHub `owner/repo`.
 * @param {string} [options.changelogText] - explicit changelog markdown (for tests).
 * @param {string} [options.changelogPath] - path to CHANGELOG.md.
 * @param {string[]} [options.fallbackSubjects] - explicit commit subjects (for tests).
 * @param {string} [options.cwd] - git working directory when reading git log.
 * @returns {string} release notes markdown.
 */
export function buildReleaseNotes({
  version,
  latest = '',
  repo = '',
  changelogText,
  changelogPath = 'CHANGELOG.md',
  fallbackSubjects,
  cwd = process.cwd(),
}) {
  const cleanVersion = String(version ?? '').trim().replace(/^v/, '');
  if (cleanVersion.length === 0) throw new Error('--version is required');

  let source = changelogText;
  if (source === undefined && existsSync(changelogPath)) {
    source = readFileSync(changelogPath, 'utf8');
  }
  let body = source !== undefined ? extractChangelogSection(source, cleanVersion) : '';

  if (body.length === 0) {
    let subjects = fallbackSubjects;
    if (subjects === undefined) {
      const range = latest ? `${latest}..HEAD` : 'HEAD';
      try {
        const out = execFileSync('git', ['log', '--pretty=format:%s', range, '--'], {
          cwd,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        subjects = out.split('\n').filter(Boolean);
      } catch (error) {
        process.stderr.write(`[extract-release-notes] git log fallback failed for ${range}: ${error?.message ?? error}\n`);
        subjects = [];
      }
    }
    body = formatCommitFallback(subjects);
  }

  if (latest && repo && !/^\*\*Full Changelog\*\*:/m.test(body)) {
    const link = `**Full Changelog**: https://github.com/${repo}/compare/${latest}...v${cleanVersion}`;
    body = body.length > 0 ? `${body}\n\n${link}` : link;
  }
  return body;
}

/**
 * Parse CLI arguments for `extract-release-notes.mjs`.
 * Supports both `--flag value` and `--flag=value`, rejecting missing values
 * and unknown arguments.
 * @param {string[]} argv
 * @returns {{ version?: string, latest?: string, repo?: string, changelogPath?: string }}
 */
export function parseArgs(argv) {
  const opts = {};
  const takeValue = (flag, index) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('-')) throw new Error(`missing value for ${flag}`);
    return value;
  };
  const takeEquals = (arg, prefix) => {
    const value = arg.slice(prefix.length);
    if (value.length === 0 || value.startsWith('-')) throw new Error(`missing value for ${prefix.slice(0, -1)}`);
    return value;
  };
  const flags = {
    '--version': 'version',
    '--latest': 'latest',
    '--repo': 'repo',
    '--changelog': 'changelogPath',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      if (i + 1 < argv.length) throw new Error(`unknown argument ${argv[i + 1]}`);
      break;
    }
    if (Object.hasOwn(flags, arg)) {
      opts[flags[arg]] = takeValue(arg, i);
      i += 1;
      continue;
    }
    let matched = false;
    for (const [flag, key] of Object.entries(flags)) {
      const prefix = `${flag}=`;
      if (arg.startsWith(prefix)) {
        opts[key] = takeEquals(arg, prefix);
        matched = true;
        break;
      }
    }
    if (!matched) throw new Error(`unknown argument ${arg}`);
  }
  return opts;
}

function isCliEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return fileURLToPath(import.meta.url) === process.argv[1];
  }
}

if (isCliEntry()) {
  const opts = parseArgs(process.argv.slice(2));
  const notes = buildReleaseNotes(opts);
  process.stdout.write(`${notes}\n`);
}
