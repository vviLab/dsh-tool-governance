import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  DEFAULT_DOCS,
  countClientDictionary,
  findDocCountMismatches,
  parseTestCount,
} from '../scripts/check-doc-counts.mjs';

test('countClientDictionary counts main and Object.assign fragments without double-counting', () => {
  const sample = [
    '    const DICTIONARY_EN = {',
    '      "一": "One",',
    '      "二": "Two",',
    '      "三": "Three",',
    '    }',
    '    Object.assign(DICTIONARY_EN, {',
    '      "四": "Four",',
    '      "五": "Five",',
    '    })',
    '    const DICTIONARY_ZH = Object.fromEntries(Object.keys(DICTIONARY_EN).map(k => [k, k]))',
  ].join('\n');

  const counts = countClientDictionary(sample);
  assert.deepEqual(counts, { main: 3, frag: 2, total: 5 });

  // Works when no Object.assign fragment block is present.
  const single = [
    '    const DICTIONARY_EN = {',
    '      "一": "One",',
    '    }',
    '    const DICTIONARY_ZH = Object.fromEntries(Object.keys(DICTIONARY_EN).map(k => [k, k]))',
  ].join('\n');
  assert.deepEqual(countClientDictionary(single), { main: 1, frag: 0, total: 1 });
});

test('countClientDictionary matches actual src/client.js dictionary size', () => {
  const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8');
  const counts = countClientDictionary(source);
  assert.ok(counts.main > 0);
  assert.ok(counts.frag > 0);
  assert.equal(counts.main + counts.frag, counts.total);
  assert.ok(DEFAULT_DOCS.includes('docs/design.md'));
  assert.ok(DEFAULT_DOCS.includes('README.en.md'));
});

test('findDocCountMismatches catches stale 3-digit and 4-digit counts while respecting historical lines', () => {
  const files = {
    'README.md': [
      '共 1024 条测试，全部 1024/1024 通过。',
      '过时数字：999 条测试，以及 888/888 通过。',
      '历史基线：此前曾有 347/347 条测试。',
      '单批最多 24 条工具，共 15 条出厂摘要。',
    ].join('\n'),
    'README.en.md': [
      'All 1024 tests pass.',
      'Stale claim: 500 entries and 999 tests.',
    ].join('\n'),
  };

  const mismatches = findDocCountMismatches({
    docs: Object.keys(files),
    readText: name => files[name],
    tests: 1024,
    main: 530,
    frag: 32,
  });

  assert.equal(mismatches.length, 4);
  assert.ok(mismatches.some(m => m.includes('README.md:2') && m.includes('999 条')));
  assert.ok(mismatches.some(m => m.includes('README.md:2') && m.includes('888/888')));
  assert.ok(mismatches.some(m => m.includes('README.en.md:2') && m.includes('500 entries')));
  assert.ok(mismatches.some(m => m.includes('README.en.md:2') && m.includes('999 tests')));
});

test('parseTestCount accepts both spec and TAP summaries', () => {
  assert.equal(parseTestCount('ℹ tests 446\nℹ suites 0\nℹ pass 446\n'), 446);
  assert.equal(parseTestCount('TAP version 13\n# tests 447\n# pass 447\n'), 447);
  assert.equal(parseTestCount('\x1b[36mℹ tests 448\x1b[0m\n'), 448);
  assert.equal(parseTestCount('no summary here'), null);
});
