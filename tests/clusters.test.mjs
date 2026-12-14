import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildClusters, clusterHintOf, clusterIdOf, clusterNameOf } from '../src/core/clusters.js';

test('built-in tools map to their cluster', () => {
  assert.equal(clusterIdOf('bash'), 'core');
  assert.equal(clusterIdOf('workflow'), 'multi-agent');
  assert.equal(clusterIdOf('maid_put'), 'maid');
  assert.equal(clusterIdOf('job_output'), 'jobs');
});

test('unknown tools fall back to mcp, prefix, or singleton clusters', () => {
  assert.equal(clusterIdOf('mcp__github__create_issue'), 'mcp:github');
  assert.equal(clusterIdOf('myplugin_do'), 'auto:myplugin');
  assert.equal(clusterIdOf('standalone'), 'auto:standalone');
  assert.match(clusterNameOf('mcp:github'), /github/);
});

test('buildClusters orders built-ins first and never loses a tool', () => {
  const clusters = buildClusters(['bash', 'workflow', 'mcp__github__create_issue', 'oddball']);
  assert.deepEqual(clusters.map(cluster => cluster.id), ['core', 'multi-agent', 'auto:oddball', 'mcp:github']);
  assert.equal(clusters[0].name, '核心高频常驻候选');
  assert.equal(clusters[0].catalogName, '核心文件与命令');
  for (const cluster of clusters) {
    assert.equal(cluster.hint, '', `built-in and automatic clusters default to empty hint (${cluster.id})`);
    assert.equal(cluster.hintEn, '', `built-in and automatic clusters default to empty hintEn (${cluster.id})`);
    assert.equal(clusterHintOf(cluster.id, 'zh'), '');
    assert.equal(clusterHintOf(cluster.id, 'en'), '');
  }
  const names = clusters.flatMap(cluster => cluster.tools).sort();
  assert.deepEqual(names, ['bash', 'mcp__github__create_issue', 'oddball', 'workflow']);
});
