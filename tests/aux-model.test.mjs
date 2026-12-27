/**
 * Unit tests for the DSH 0.4 auxiliary-model slot integration.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDraftAuxRoute, DRAFT_AUX_SETTINGS_NS, DRAFT_AUX_TASK } from '../src/core/aux-model.js';

test('prefers the official bindSlot entry and registers one empty preference', async () => {
  const events = [];
  let bound;
  const service = {
    registerPreference(task, read) {
      events.push(['preference', task, read()]);
      return () => events.push(['preference-disposed', task]);
    },
  };
  const route = createDraftAuxRoute({
    ctx: { marker: 'plugin-context' },
    getService: () => service,
    loadModule: async () => ({
      AuxiliaryModel: {
        bindSlot(ctx, task, page) {
          bound = { ctx, task, page };
          return {
            async resolve(primary, signal) {
              return { route: { provider: 'aux', model: 'flash' }, configure() {} };
            },
          };
        },
      },
    }),
  });
  const resolved = await route.resolve({ provider: 'primary', model: 'general' });
  assert.equal(resolved.provider, 'aux');
  assert.equal(resolved.model, 'flash');
  assert.equal(typeof resolved.configure, 'function', 'the host configure selector is forwarded');
  assert.equal(bound.ctx.marker, 'plugin-context');
  assert.equal(bound.page, 'builtin');
  assert.equal(bound.task.id, 'tool-governance-draft');
  assert.equal(bound.task.defaultModel, 'auxiliary');
  assert.equal(bound.task.defaultEffort, 'lowest');
  assert.deepEqual(bound.task.label, { zh: '工具治理文案起草', en: 'Tool governance drafting' });
  assert.deepEqual(events, [['preference', 'tool-governance-draft', {}]]);

  // A second resolution reuses the bound slot and does not re-register.
  const again = await route.resolve({ provider: 'primary', model: 'general' });
  assert.equal(again.provider, 'aux');
  assert.equal(again.model, 'flash');
  assert.equal(events.length, 1);

  route.dispose();
  assert.deepEqual(events, [
    ['preference', 'tool-governance-draft', {}],
    ['preference-disposed', 'tool-governance-draft'],
  ]);
  assert.equal(await route.resolve({ provider: 'primary', model: 'general' }), undefined);
});

test('falls back to service register/select and follows service replacement', async () => {
  function makeService(name) {
    return {
      registered: [],
      registerDisposers: [],
      preferences: [],
      preferenceDisposers: [],
      selected: undefined,
      checkDeclaration(task) {
        this.declared = task;
      },
      register(descriptor) {
        this.registered.push(descriptor);
        return () => this.registerDisposers.push(descriptor.id);
      },
      registerPreference(task, read) {
        this.preferences.push({ task, value: read() });
        return () => this.preferenceDisposers.push(task);
      },
      async select(descriptor, warn, primary, signal) {
        this.selected = { descriptor, primary };
        return { route: { provider: name, model: 'fallback-model' } };
      },
    };
  }
  const first = makeService('first');
  let current = first;
  let loaderCalls = 0;
  const route = createDraftAuxRoute({
    getService: () => current,
    loadModule: async () => {
      loaderCalls += 1;
      throw new Error('host package not installed');
    },
  });
  const primary = { provider: 'primary', model: 'general' };
  assert.deepEqual(await route.resolve(primary), { provider: 'first', model: 'fallback-model' });
  assert.equal(loaderCalls, 1);
  assert.equal(first.registered.length, 1);
  assert.equal(first.registered[0].id, DRAFT_AUX_TASK.id);
  assert.equal(first.registered[0].settingsNs, DRAFT_AUX_SETTINGS_NS);
  assert.equal(first.registered[0].defaultModel, 'auxiliary');
  assert.equal(first.registered[0].defaultEffort, 'lowest');
  assert.deepEqual(first.preferences, [{ task: 'tool-governance-draft', value: {} }]);
  assert.deepEqual(first.selected.primary, primary);

  // Repeated resolution reuses the existing registration.
  assert.deepEqual(await route.resolve(primary), { provider: 'first', model: 'fallback-model' });
  assert.equal(first.registered.length, 1);
  assert.equal(first.preferences.length, 1);

  // A replaced service gets its own registration and preference.
  const second = makeService('second');
  current = second;
  assert.deepEqual(await route.resolve(primary), { provider: 'second', model: 'fallback-model' });
  assert.deepEqual(first.registerDisposers, ['tool-governance-draft']);
  assert.equal(second.registered.length, 1);
  assert.equal(second.preferences.length, 1);

  route.dispose();
  assert.deepEqual(second.registerDisposers, ['tool-governance-draft']);
  assert.deepEqual(first.preferenceDisposers, ['tool-governance-draft']);
  assert.deepEqual(second.preferenceDisposers, ['tool-governance-draft']);
});

test('returns undefined on missing services, malformed routes, conflicts, and failures', async () => {
  let loaderCalls = 0;
  const missing = createDraftAuxRoute({
    getService: () => undefined,
    loadModule: async () => {
      loaderCalls += 1;
      return {};
    },
  });
  assert.equal(await missing.resolve({ provider: 'p', model: 'm' }), undefined);
  assert.equal(loaderCalls, 0);
  missing.dispose();

  const throwing = createDraftAuxRoute({
    getService: () => ({
      register: () => () => {},
      registerPreference: () => {
        throw new Error('Duplicate preferences');
      },
      async select() {
        throw new Error('auxiliary task unavailable');
      },
    }),
    loadModule: async () => ({}),
  });
  assert.equal(await throwing.resolve({ provider: 'p', model: 'm' }), undefined);
  throwing.dispose();

  const malformed = createDraftAuxRoute({
    getService: () => ({
      register: () => () => {},
      async select() {
        return { route: { provider: '', model: 'm' } };
      },
    }),
    loadModule: async () => ({}),
  });
  assert.equal(await malformed.resolve({ provider: 'p', model: 'm' }), undefined);
  malformed.dispose();

  const warnings = [];
  const warningRoute = createDraftAuxRoute({
    getService: () => ({
      register: () => () => {},
      async select(descriptor, warn) {
        warn('missing preference row');
        warn('missing preference row');
        return { route: { provider: 'aux', model: 'm' } };
      },
    }),
    loadModule: async () => ({}),
    logger: message => warnings.push(message),
  });
  assert.deepEqual(await warningRoute.resolve(undefined), { provider: 'aux', model: 'm' });
  assert.deepEqual(warnings, ['missing preference row']);
  warningRoute.dispose();

  const withConfigure = createDraftAuxRoute({
    getService: () => ({
      register: () => () => {},
      async select() {
        return {
          route: { provider: 'aux', model: 'm' },
          configure: (controls, info) => ({
            ...controls,
            reasoningEffort: info.reasoning.efforts[0].id,
          }),
        };
      },
    }),
    loadModule: async () => ({}),
  });
  const resolved = await withConfigure.resolve({ provider: 'p', model: 'm' });
  assert.equal(typeof resolved.configure, 'function');
  assert.deepEqual(
    resolved.configure({ temperature: 0.2 }, { reasoning: { efforts: [{ id: 'lowest' }] } }),
    { temperature: 0.2, reasoningEffort: 'lowest' },
  );
  withConfigure.dispose();
});
