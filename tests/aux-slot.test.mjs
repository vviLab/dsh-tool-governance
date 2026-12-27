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

test('declares the drafting task at startup even before any route resolution', () => {
  let registered;
  let declaredDisposed = 0;
  const ctx = fakeCtx({
    auxiliaryModel: {
      register(task) {
        registered = task;
        return () => {
          declaredDisposed += 1;
        };
      },
      registerPreference() {
        return () => {};
      },
    },
  });
  apply(ctx, {});
  assert.deepEqual(registered, {
    id: 'tool-governance-draft',
    label: { zh: '工具治理文案起草', en: 'Tool governance drafting' },
    defaultModel: 'auxiliary',
    defaultEffort: 'lowest',
    settingsNs: 'auxiliary-model-tool-governance-draft',
  });
  assert.equal(typeof ctx.effects[0], 'function');
  ctx.effects[0]();
  assert.equal(declaredDisposed, 1);
  // A stale conflicting declaration must not crash the settings row.
  const conflicting = fakeCtx({
    auxiliaryModel: {
      register() {
        throw new Error('AUXILIARY_TASK_CONFLICT');
      },
      registerPreference() {
        return () => {};
      },
    },
  });
  assert.doesNotThrow(() => apply(conflicting, {}));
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
