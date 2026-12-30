import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clustersWithFrequency,
  definitionChars,
  definitionTokens,
  describeTools,
  estimateTokens,
  sessionCount,
} from '../src/core/scan.js';

test('estimateTokens and sessionCount handle strings, numbers, NaN, Infinity and negatives', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abcdef'), Math.round(6 * 0.3));
  assert.equal(estimateTokens('工具治理'), Math.round(4 * 0.6));
  assert.equal(estimateTokens('ab中文'), Math.round(2 * 0.3 + 2 * 0.6));
  assert.equal(estimateTokens(100), 33);
  assert.equal(estimateTokens(0), 0);
  assert.equal(estimateTokens(-50), 0);
  assert.equal(estimateTokens(Number.NaN), 0);
  assert.equal(estimateTokens(Number.POSITIVE_INFINITY), 0);
  assert.equal(estimateTokens(null), 0);

  assert.equal(sessionCount(5), 5);
  assert.equal(sessionCount(0), 0);
  assert.equal(sessionCount(-3), 0);
  assert.equal(sessionCount(Number.NaN), 0);
  assert.equal(sessionCount('5'), 0);
});

test('describeTools deduplicates by name, survives throwing description getters and circular params', () => {
  const throwingDesc = {
    name: 'dynamic_getter',
    get description() { throw new Error('getter threw'); },
    parameters: { type: 'object' },
  };
  const circular = { name: 'circ_tool', description: 'ok', parameters: {} };
  circular.parameters.self = circular.parameters;

  const { tools, names } = describeTools([
    null,
    { name: 123 },
    { name: 'bash', description: 'first', parameters: {} },
    { name: 'bash', description: 'latest override', parameters: {} },
    throwingDesc,
    circular,
  ]);

  assert.deepEqual([...names].sort(), ['bash', 'circ_tool', 'dynamic_getter']);
  assert.equal(tools.length, 3);
  const bash = tools.find(t => t.name === 'bash');
  assert.equal(bash.description, 'latest override');
  assert.equal(bash.chars, definitionChars({ name: 'bash', description: 'latest override', parameters: {} }));
  assert.equal(bash.tokens, definitionTokens({ name: 'bash', description: 'latest override', parameters: {} }));

  const dyn = tools.find(t => t.name === 'dynamic_getter');
  assert.equal(dyn.description, '');
  assert.ok(dyn.chars > 0);

  const circ = tools.find(t => t.name === 'circ_tool');
  assert.equal(circ.chars, 0);
  assert.equal(circ.tokens, 0);
});

test('clustersWithFrequency tolerates null frequency, null rows, and prototype key names', () => {
  const withNullFreq = clustersWithFrequency(['bash', 'toString'], null);
  const flatNull = withNullFreq.flatMap(c => c.tools);
  assert.equal(flatNull.find(t => t.name === 'toString').rate, null);
  assert.equal(flatNull.find(t => t.name === 'bash').visibleSessions, null);

  const withNullRow = clustersWithFrequency(['bash', 'constructor'], {
    bash: null,
  });
  const flatRow = withNullRow.flatMap(c => c.tools);
  assert.equal(flatRow.find(t => t.name === 'bash').rate, null);
  assert.equal(flatRow.find(t => t.name === 'constructor').rate, null);
});
