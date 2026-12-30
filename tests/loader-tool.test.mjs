import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLoaderTool } from '../src/core/loader-tool.js';
import { MAX_CLUSTER_BATCH } from '../src/core/policy.js';

function baseEnv(overrides = {}) {
  return {
    existing: new Set(['read_pdf', 'visualize', 'bash', 'disabled_tool']),
    loadable: new Set(['read_pdf', 'visualize']),
    disabled: new Set(['disabled_tool']),
    clusters: [
      { id: 'docs', tools: ['read_pdf'] },
      { id: 'media', tools: ['visualize'] },
    ],
    ...overrides,
  };
}

test('loader-tool rolls back state.loaded when applyAgent throws', async () => {
  const state = { mode: 'governance', skipped: false, loaded: new Set(['existing_loaded']), pinned: new Set(['bash']) };
  let recorded = false;
  const loader = createLoaderTool({
    agentState: () => state,
    applyAgent: () => { throw new Error('restrict exploded'); },
    environment: () => baseEnv(),
    record: () => { recorded = true; },
  });

  const res = await loader.execute({ names: ['read_pdf'] }, { agent: { id: 'a1' } });
  assert.equal(res.ok, false);
  assert.deepEqual(res.loaded, []);
  assert.deepEqual(res.rejected, [{ name: 'read_pdf', reason: 'failed' }]);
  assert.deepEqual([...state.loaded], ['existing_loaded']);
  assert.equal(recorded, false);
});

test('loader-tool rolls back missing targets from verifyVisible, tolerates throwing verifyVisible, and isolates record/collectGuidance errors', async () => {
  const state1 = { mode: 'governance', skipped: false, loaded: new Set(), pinned: new Set() };
  const missingVerify = createLoaderTool({
    agentState: () => state1,
    applyAgent: () => true,
    verifyVisible: (_s, targets) => targets,
    environment: () => baseEnv(),
    record: () => {},
  });
  const failed = await missingVerify.execute({ names: ['read_pdf'] }, { agent: { id: 'a1' } });
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.loaded, []);
  assert.equal(failed.rejected.length, 1);
  assert.equal(failed.rejected[0].name, 'read_pdf');
  assert.equal(failed.rejected[0].reason, 'failed');
  assert.match(failed.rejected[0].message, /did not appear/);
  assert.equal(state1.loaded.size, 0);

  // When verifyVisible throws, loader degrades cleanly instead of crashing.
  const stateThrow = { mode: 'governance', skipped: false, loaded: new Set(), pinned: new Set() };
  const throwingVerify = createLoaderTool({
    agentState: () => stateThrow,
    applyAgent: () => true,
    verifyVisible: () => { throw new Error('visible probe failed'); },
    environment: () => baseEnv(),
    record: () => {},
  });
  const degraded = await throwingVerify.execute({ names: ['read_pdf'] }, { agent: { id: 'a1b' } });
  assert.equal(degraded.ok, true);
  assert.deepEqual(degraded.loaded, ['read_pdf']);

  // When applyAgent & verifyVisible succeed, throwing in record() or collectGuidance()
  // must not fail the tool call or leave state diverged.
  const state2 = { mode: 'governance', skipped: false, loaded: new Set(), pinned: new Set() };
  const isolated = createLoaderTool({
    agentState: () => state2,
    applyAgent: () => true,
    verifyVisible: () => [],
    environment: () => baseEnv(),
    record: () => { throw new Error('record store down'); },
    collectGuidance: async () => { throw new Error('guidance exploded'); },
  });
  const ok = await isolated.execute({ names: ['read_pdf'] }, { agent: { id: 'a2' } });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.loaded, ['read_pdf']);
  assert.equal(state2.loaded.has('read_pdf'), true);
  assert.equal(ok.guidance, undefined);
});

test('loader-tool reports pinned tools as alreadyLoaded and enforces clusters maxItems schema cap', async () => {
  const state = { mode: 'governance', skipped: false, loaded: new Set(), pinned: new Set(['read_pdf']) };
  const loader = createLoaderTool({
    agentState: () => state,
    applyAgent: () => true,
    environment: () => baseEnv(),
    record: () => {},
  });

  assert.equal(loader.parameters.properties.clusters.maxItems, MAX_CLUSTER_BATCH);

  const res = await loader.execute({ names: ['read_pdf'] }, { agent: { id: 'a3' } });
  assert.equal(res.ok, true);
  assert.deepEqual(res.loaded, []);
  assert.deepEqual(res.alreadyLoaded, ['read_pdf']);

  // Passing more than MAX_CLUSTER_BATCH clusters rejects overflow cleanly.
  const manyClusters = Array.from({ length: MAX_CLUSTER_BATCH + 2 }, (_, i) => `c_${i}`);
  const overflow = await loader.execute({ clusters: manyClusters }, { agent: { id: 'a4' } });
  assert.equal(overflow.ok, false);
  assert.ok(overflow.rejected.some(item => item.reason === 'batch_limit'));
});
