#!/usr/bin/env node
/**
 * Extract release notes for a given version from CHANGELOG.md, falling back to
 * grouped git commit subjects when the version section is missing or empty.
 * @module scripts/extract-release-notes
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Extract the markdown body for `## [v<version>]` or `## [<version>]`.
 * @param {string} markdown - full CHANGELOG.md contents.
 * @param {string} version - semver string with or without leading `v`.
 * @returns {string} trimmed section body, or empty string if not found.
 */
export function extractChangelogSection(markdown, version) {
  if (typeof markdown !== 'string' || typeof version !== 'string') return '';
  const clean = version.trim().replace(/^v/, '');
  if (clean.length === 0) return '';
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingRe = new RegExp(`^##\\s+\\[?v?${escaped}\\]?(?:\\s|$).*$`, 'm');
  const match = headingRe.exec(markdown);
  if (match === null) return '';
  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const nextHeading = /^##\s+/m.exec(rest);
  const body = nextHeading === null ? rest : rest.slice(0, nextHeading.index);
  return body.trim();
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
        const out = execFileSync('git', ['log', range, '--pretty=format:%s'], {
          cwd,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        subjects = out.split('\n').filter(Boolean);
      } catch {
        subjects = [];
      }
    }
    body = formatCommitFallback(subjects);
  }

  if (latest && repo && !body.includes('Full Changelog')) {
    const link = `**Full Changelog**: https://github.com/${repo}/compare/${latest}...v${cleanVersion}`;
    body = body.length > 0 ? `${body}\n\n${link}` : link;
  }
  return body;
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--version') opts.version = argv[++i];
    else if (flag === '--latest') opts.latest = argv[++i];
    else if (flag === '--repo') opts.repo = argv[++i];
    else if (flag === '--changelog') opts.changelogPath = argv[++i];
  }
  return opts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opts = parseArgs(process.argv.slice(2));
  const notes = buildReleaseNotes(opts);
  process.stdout.write(`${notes}\n`);
}
