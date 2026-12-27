/**
 * Unit tests for the drafting task's independent auxiliary-model settings row.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Config, apply, name } from '../src/aux-slot.js';

function fakeCtx(services) {
  const injected = [];
  const effects = [];
  return {
    fiber: { id: 'row-fiber' },
    injected,
    effects,
    inject(deps, callback) {
      injected.push(deps);
      const child = {
        effect(fn) {
          effects.push(fn());
        },
        ...services,
      };
      callback(child);
    },
  };
}

test('registers the task preference and reads lazy config values', () => {
  let currentModel = 'auxiliary';
  let currentEffort = 'lowest';
  let registered;
  let disposedPreference = 0;
  const ctx = fakeCtx({
    auxiliaryModel: {
      registerPreference(task, read) {
        registered = { task, read };
        return () => {
          disposedPreference += 1;
        };
      },
    },
    settings: {
      configure(presentation, owner) {
        assert.deepEqual(presentation, { auto: false });
        assert.equal(owner, ctx.fiber);
        return () => {};
      },
    },
  });
  apply(ctx, {
    model: { get: () => currentModel },
    reasoningEffort: { get: () => currentEffort },
  });
  assert.equal(name, 'tool-governance-aux-slot');
  assert.equal(registered.task, 'tool-governance-draft');
  assert.deepEqual(registered.read(), { model: 'auxiliary', reasoningEffort: 'lowest' });
  currentModel = { provider: 'deepseek-official', model: 'deepseek-flash' };
  currentEffort = undefined;
  assert.deepEqual(registered.read(), { model: { provider: 'deepseek-official', model: 'deepseek-flash' } });
  assert.deepEqual(ctx.injected, [['auxiliaryModel'], ['settings']]);
  assert.equal(ctx.effects.length, 2);
});

test('accepts plain config values and omits empty preferences', () => {
  let registered;
  const ctx = fakeCtx({
    auxiliaryModel: {
      registerPreference(task, read) {
        registered = { task, read };
        return () => {};
      },
    },
  });
  apply(ctx, { model: 'primary', reasoningEffort: '' });
  assert.deepEqual(registered.read(), { model: 'primary' });
});

test('ignores missing or partial host services without failing', () => {
  const ctx = {
    fiber: { id: 'row-fiber' },
    inject(deps, callback) {
      const child = deps[0] === 'auxiliaryModel'
        ? { auxiliaryModel: {} }
        : { settings: {} };
      callback(child);
    },
  };
  assert.doesNotThrow(() => apply(ctx, {}));
  assert.doesNotThrow(() => apply({ fiber: {} }, { model: undefined }));
});

test('fallback schema is absent when the host schema package is unavailable', () => {
  // The repository test environment has no host packages; the row must still load.
  assert.ok(Config === undefined || typeof Config.toJSON === 'function');
});
