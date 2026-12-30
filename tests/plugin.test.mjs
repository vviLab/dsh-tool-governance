/**
 * Integration tests for the plugin wiring, driven by a minimal in-memory
 * Cordis-shaped host: real events, real mask application, real loader and
 * route handler, without a DSH process.
 */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../src/index.js';

const CORE_TOOLS = ['bash', 'read', 'edit', 'workflow', 'web_fetch', 'subagent'];
const PTC_ENTRY = 'run_code';

function definition(name) {
  return { name, description: `desc of ${name}`, parameters: { type: 'object', properties: { q: { type: 'string' } } } };
}

function makeHost({ preset = 'standard', presets: customPresets, compositions, kind = 'native', realPtcRoot = false, exposeToolsLookup = false, strictOwnLayerCollisions = false, stackedRestricts = false, tools = CORE_TOOLS, presetExtra = [], ownLayer = [], hideFromAgent = [], scopeHidden = [], acquireFails = false, narrowScope = false, presetScoped = false, policy, sessionData, auxiliaryModel } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'tg-host-'));
  const dir = join(home, 'profiles', preset);
  const definitions = new Map(tools.map(name => [name, definition(name)]));
  const ownDefinitions = new Map(ownLayer.map(name => [name, definition(name)]));
  if (kind === 'ptc') ownDefinitions.set(PTC_ENTRY, definition(PTC_ENTRY));
  const agentOwn = new Map();
  const ownOfAgent = agentId => {
    if (!agentOwn.has(agentId)) agentOwn.set(agentId, new Map());
    return agentOwn.get(agentId);
  };
  const anyAgentOwn = name => {
    for (const tools of agentOwn.values()) {
      const found = tools.get(name);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const defOf = name => definitions.get(name) ?? ownDefinitions.get(name) ?? anyAgentOwn(name);
  // Tools the plugin registers itself; with `presetScoped` the rest of the
  // definitions live only in the preset scope, as in the real web profile.
  const registered = new Set();
  const unscopedNames = () => new Set(presetScoped ? [...registered] : [...definitions.keys()]);
  const unscopedGet = name => (presetScoped ? (registered.has(name) ? definitions.get(name) : undefined) : defOf(name));
  const extraNames = new Set(presetExtra);
  const denyByAgent = new Map();
  const restrictMasksByAgent = new Map();
  const effectiveDenied = agentId => {
    if (!stackedRestricts) return denyByAgent.get(agentId) ?? new Set();
    const out = new Set();
    for (const mask of restrictMasksByAgent.get(agentId) ?? []) {
      for (const name of mask) out.add(name);
    }
    return out;
  };
  const syncDenySummary = agentId => {
    const union = effectiveDenied(agentId);
    if (union.size > 0) denyByAgent.set(agentId, union);
    else denyByAgent.delete(agentId);
  };
  const ownByAgent = new Map();
  const restrictCalls = [];
  let restrictFailures = 0;
  const listeners = new Map();
  const logs = [];
  const sections = [];
  const routes = [];
  const agents = [];
  let currentPreset = preset;
  const presets = customPresets ?? [
    { id: 'standard', name: 'Standard', broken: false },
    { id: 'minimal', name: 'Minimal', broken: false },
  ];

  const emit = (event, ...args) => {
    for (const listener of listeners.get(event) ?? []) {
      try {
        listener(...args);
      } catch {
        // Host listeners fail independently.
      }
    }
  };

  const hidden = new Set(hideFromAgent);
  const hiddenByAgent = new Map();
  // `scopeHidden` models an upstream Agent-gated registry such as univer's
  // `skill-gate`: the definition is globally registered yet absent from both
  // the preset-scope view and an idle Agent's view until the gate opens.
  const hiddenFromScope = new Set(scopeHidden);
  const agentVisible = agent => {
    const names = new Set(kind === 'ptc' ? [PTC_ENTRY] : [...definitions.keys()]);
    if (kind !== 'ptc') {
      for (const name of effectiveDenied(agent.id)) names.delete(name);
      for (const name of hidden) names.delete(name);
      for (const name of hiddenByAgent.get(agent.id) ?? []) names.delete(name);
      for (const name of hiddenFromScope) names.delete(name);
    }
    for (const name of ownByAgent.get(agent.id) ?? []) names.add(name);
    for (const name of ownOfAgent(agent.id).keys()) names.add(name);
    return names;
  };
  // PTC programs reach tools through bindings the host resolves from the
  // Agent scope; a restricted name has no binding, exactly like the native
  // view. This is what a `tg_load_tools` call actually changes for a PTC Agent.
  const bindingsOf = agent => {
    if (kind !== 'ptc') return new Set();
    const masked = effectiveDenied(agent.id);
    return new Set([...definitions.keys(), ...ownDefinitions.keys()].filter(name => !masked.has(name)));
  };

  const underlyingVisibleMap = scope => {
    const out = new Map();
    if (scope === undefined) {
      for (const name of unscopedNames()) {
        const def = definitions.get(name);
        if (def !== undefined) out.set(name, def);
      }
      return out;
    }
    if (scope.preset === '__ptc_only__') return out;
    if (scope.preset !== undefined) {
      for (const name of [...definitions.keys(), ...extraNames]) {
        if (hiddenFromScope.has(name)) continue;
        const def = definitions.get(name) ?? definition(name);
        out.set(name, def);
      }
      return out;
    }
    const denied = effectiveDenied(scope.id);
    for (const name of [...definitions.keys(), ...extraNames]) {
      if (denied.has(name) || hidden.has(name) || hiddenByAgent.get(scope.id)?.has(name) || hiddenFromScope.has(name)) continue;
      const def = definitions.get(name) ?? definition(name);
      out.set(name, def);
    }
    for (const name of ownByAgent.get(scope.id) ?? []) {
      const def = ownDefinitions.get(name) ?? definition(name);
      if (name !== PTC_ENTRY) out.set(name, def);
    }
    for (const [name, def] of ownOfAgent(scope.id)) {
      if (name !== PTC_ENTRY) out.set(name, def);
    }
    return out;
  };
  const underlyingNames = scope => {
    const restrictable = new Set(unscopedNames());
    if (scope !== undefined && scope.preset !== '__ptc_only__') {
      for (const name of [...definitions.keys(), ...extraNames]) restrictable.add(name);
    }
    const known = new Set(restrictable);
    if (scope !== undefined && scope.preset === undefined) {
      for (const name of ownByAgent.get(scope.id) ?? []) {
        if (name !== PTC_ENTRY) known.add(name);
      }
      for (const name of ownOfAgent(scope.id).keys()) {
        if (name !== PTC_ENTRY) known.add(name);
      }
    }
    return { restrictable, known };
  };
  const stepBindingsCache = new Map();
  const declaredBindings = (agent, step) => {
    const key = `${agent.id}:${step}`;
    if (!stepBindingsCache.has(key)) {
      emit('step/start', { agent });
      stepBindingsCache.set(key, new Map(underlyingVisibleMap(agent)));
    }
    return stepBindingsCache.get(key);
  };

  const scopeVisible = scope => {
    if (realPtcRoot && kind === 'ptc') return new Set([PTC_ENTRY]);
    if (scope === undefined) return unscopedNames();
    if (scope.preset === '__ptc_only__') return new Set([PTC_ENTRY]);
    if (scope.preset !== undefined) {
      if (kind === 'ptc') return new Set([PTC_ENTRY]);
      return new Set([...definitions.keys(), ...extraNames].filter(name => !hiddenFromScope.has(name)));
    }
    return agentVisible(scope);
  };

  const makeCtx = extra => ({
    logger: () => ({ warn: message => logs.push(message) }),
    get: name => extra[name],
    on: (event, listener) => {
      const bucket = listeners.get(event) ?? [];
      bucket.push(listener);
      listeners.set(event, bucket);
      return () => {
        const index = (listeners.get(event) ?? []).indexOf(listener);
        if (index !== -1) listeners.get(event).splice(index, 1);
      };
    },
    effect: fn => {
      const dispose = fn();
      if (typeof dispose === 'function') extra.disposers.push(dispose);
    },
    inject: (deps, callback) => {
      if (deps.every(name => extra[name] !== undefined)) callback(makeCtx(extra));
    },
  });

  const scopedTools = agent => ({
    getAll: () => [...agentVisible(agent)].map(name => ownOfAgent(agent.id).get(name) ?? defOf(name)).filter(Boolean),
    get: name => ownOfAgent(agent.id).get(name) ?? defOf(name),
    register: tool => {
      if (strictOwnLayerCollisions && ownOfAgent(agent.id).has(tool.name)) {
        throw new Error(`tool "${tool.name}" is already registered in this scope`);
      }
      ownOfAgent(agent.id).set(tool.name, tool);
      emit('tools/change');
      return () => {
        ownOfAgent(agent.id).delete(tool.name);
        emit('tools/change');
      };
    },
    restrict: filter => {
      // Mirror the host contract (dsh-tools `restrict()`): a scoped context,
      // a non-empty filter, never the PTC entry, and `allow` naming only known
      // inherited tools. A violation means the plugin built a broken filter.
      const allow = filter?.allow;
      const deny = filter?.deny;
      if (allow === undefined && deny === undefined) throw new Error('tools.restrict({}) is a no-op: pass `allow` and/or `deny`');
      if ([...allow ?? [], ...deny ?? []].includes(PTC_ENTRY)) throw new Error(`tools.restrict() cannot name reserved PTC program entry "${PTC_ENTRY}"`);
      if (restrictFailures > 0) {
        restrictFailures -= 1;
        throw new Error('injected restrict failure');
      }
      restrictCalls.push({ agent: agent.id, deny: [...(deny ?? [])].sort() });
      const mask = new Set(deny);
      if (stackedRestricts) {
        let bucket = restrictMasksByAgent.get(agent.id);
        if (bucket === undefined) {
          bucket = new Set();
          restrictMasksByAgent.set(agent.id, bucket);
        }
        bucket.add(mask);
        syncDenySummary(agent.id);
        emit('tools/change');
        return () => {
          bucket.delete(mask);
          if (bucket.size === 0) restrictMasksByAgent.delete(agent.id);
          syncDenySummary(agent.id);
          emit('tools/change');
        };
      }
      denyByAgent.set(agent.id, mask);
      emit('tools/change');
      return () => {
        // Match the real scope semantics: disposing an older mask must not
        // erase a newer mask installed for the same Agent.
        if (denyByAgent.get(agent.id) === mask) denyByAgent.delete(agent.id);
        emit('tools/change');
      };
    },
  });

  const extra = {
    disposers: [],
    ...(sessionData !== undefined ? { sessionData } : {}),
    ...(auxiliaryModel !== undefined ? { auxiliaryModel } : {}),
    tools: {
      getAll: scope => {
        if (realPtcRoot && kind === 'ptc') return [ownDefinitions.get(PTC_ENTRY)];
        return [...scopeVisible(scope)].map(name => (scope === undefined ? unscopedGet(name) : defOf(name))).filter(Boolean);
      },
      // A masked definition is unresolvable through the Agent scope, exactly as
      // in the real host: `get` answers for the restricted view, not the preset.
      get: (name, scope) => {
        if (realPtcRoot && kind === 'ptc') return name === PTC_ENTRY ? ownDefinitions.get(PTC_ENTRY) : undefined;
        return (scope === undefined
          ? unscopedGet(name)
          : (ownOfAgent(scope.id).get(name) ?? (effectiveDenied(scope.id).has(name) ? undefined : defOf(name))));
      },
      ...(realPtcRoot || exposeToolsLookup ? {
        visible: scope => underlyingVisibleMap(scope),
        registered: (name, scope) => underlyingVisibleMap(scope).get(name),
        names: scope => underlyingNames(scope),
      } : {}),
      register: tool => {
        definitions.set(tool.name, tool);
        registered.add(tool.name);
        emit('tools/change');
        return () => {
          definitions.delete(tool.name);
          registered.delete(tool.name);
          emit('tools/change');
        };
      },
      restrict: () => {
        throw new Error('tools.restrict() requires a scoped context');
      },
    },
    agents: { list: () => agents },
    agentPresets: {
      list: async () => presets,
      composedPreset: () => currentPreset,
      ...(compositions !== undefined ? { inspectCompositions: scope => (typeof compositions === 'function' ? compositions(scope) : compositions) } : {}),
      acquireScope: async id => {
        if (acquireFails) throw new Error('preset scope unavailable');
        return { key: { preset: narrowScope ? '__ptc_only__' : id }, [Symbol.asyncDispose]: async () => {} };
      },
    },
    systemPrompt: {
      section: options => {
        const record = { ...options };
        sections.push(record);
        return () => {
          const index = sections.indexOf(record);
          if (index !== -1) sections.splice(index, 1);
        };
      },
      getSectionOrder: () => 4900,
    },
    profileContext: { name: preset, dir, home },
    webServer: {
      register: route => {
        routes.push(route);
        return () => {};
      },
    },
  };

  if (policy !== undefined) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'tool-governance.json'), JSON.stringify(policy));
  }

  const host = {
    home,
    dir,
    ctx: makeCtx(extra),
    logs,
    sections,
    routes,
    agents,
    definitions,
    denyByAgent,
    restrictCalls,
    presetExtra,
    declaredBindings,
    failNextRestrict() {
      restrictFailures += 1;
    },
    async createAgentAsync(id, options) {
      const agent = this.createAgent(id, options);
      await new Promise(resolve => setTimeout(resolve, 10));
      return agent;
    },
    createAgent(id, { origin, depth = 0, seeded = false, events, snapshotEvents, readEvents, readonlyView, requestHeader, hideTools } = {}) {
      if (Array.isArray(hideTools) && hideTools.length > 0) hiddenByAgent.set(id, new Set(hideTools));
      const session = { id: `session-${id}`, header: { origin, delegationDepth: depth, ...(seeded ? { isSeeded: true } : {}) } };
      // Restore reads the session through capability probes; tests supply the
      // same shapes a resumed or forked session exposes. The real host Session
      // exposes `readonlyView().evaluateState()`, async `readEvents()`, and
      // deprecated `snapshotEvents()` — never `events()` — so each test opts in
      // to the exact reader shape it exercises.
      if (events !== undefined) session.snapshotEvents = typeof events === 'function' ? events : () => events;
      if (snapshotEvents !== undefined) session.snapshotEvents = typeof snapshotEvents === 'function' ? snapshotEvents : () => snapshotEvents;
      if (readEvents !== undefined) session.readEvents = typeof readEvents === 'function' ? readEvents : async () => readEvents;
      if (readonlyView !== undefined) session.readonlyView = typeof readonlyView === 'function' ? readonlyView : () => readonlyView;
      if (requestHeader !== undefined) session.requestHeader = () => requestHeader;
      const agent = { id, session, ctx: undefined };
      const agentCtx = makeCtx(extra);
      const scoped = scopedTools(agent);
      agentCtx.tools = scoped;
      const baseGet = agentCtx.get;
      agentCtx.get = name => (name === 'tools' ? scoped : baseGet(name));
      agent.ctx = agentCtx;
      if (ownLayer.length > 0) ownByAgent.set(agent.id, new Set(ownLayer));
      agents.push(agent);
      emit('agent/created', { agent });
      return agent;
    },
    visibleNames(agent) {
      return [...agentVisible(agent)].filter(name => defOf(name) !== undefined).sort();
    },
    /** Names a PTC program can bind for this Agent; empty for a native host. */
    bindingsOf(agent) {
      return [...bindingsOf(agent)].sort();
    },
    loaderFor(agent) {
      return ownOfAgent(agent.id).get('tg_load_tools');
    },
    catalog(agent) {
      for (let i = sections.length - 1; i >= 0; i -= 1) {
        const item = sections[i];
        if (item.name !== 'tool-governance:catalog') continue;
        const text = typeof item.text === 'function' ? item.text({ agent }) : item.text;
        if (typeof text === 'string' && text.length > 0) return text;
      }
      return '';
    },
    async assemble(assembly, context = {}) {
      let current = assembly;
      for (const listener of listeners.get('system-prompt/assemble') ?? []) {
        current = await listener(current, context, async () => current);
      }
      return current;
    },
    emitStepStart(agent) {
      emit('step/start', { agent });
    },
    setPreset(nextPreset) {
      currentPreset = nextPreset;
    },
    emit,
    listenerCount(event) {
      return (listeners.get(event) ?? []).length;
    },
    disposePlugin() {
      for (const dispose of extra.disposers.splice(0).reverse()) {
        try {
          dispose();
        } catch {
          // Individual teardown failures do not mask others.
        }
      }
    },
    dispose() {
      this.disposePlugin();
      // Every host owns a fresh profile directory; leaving them behind made a
      // long test run litter the system temp directory.
      try {
        rmSync(home, { recursive: true, force: true });
      } catch {
        // A read-only leftover must not fail the teardown.
      }
    },
  };
  return host;
}

function loader(host, agent) {
  return host.loaderFor(agent);
}

function fakeResponse() {
  return {
    status: undefined,
    headers: undefined,
    body: '',
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

function fakeRequest(method, url, body) {
  const req = {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body));
    },
  };
  return req;
}

test('passthrough registers neither loader nor mask and stays byte-identical', async () => {
  const host = makeHost();
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.equal(host.definitions.has('tg_load_tools'), false);
    assert.equal(host.denyByAgent.has('a1'), false);
    assert.equal(host.catalog(agent), '');
  } finally {
    host.dispose();
  }
});

test('sessionData registration returns the loaded fold through getState before evaluateState and readEvents', async () => {
  const registers = [];
  let released = 0;
  const sessionData = {
    register(definition) {
      registers.push(definition);
      return () => {
        released += 1;
      };
    },
  };
  const host = makeHost({
    sessionData,
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    assert.equal(registers.length, 1);
    assert.equal(registers[0].key, 'tool-governance:loaded');
    let evaluateStateCalls = 0;
    let readEventsCalls = 0;
    let seenKey;
    const fold = { loaded: new Set(['workflow', 'web_fetch']), unexpandedArgs: [], pendingCalls: new Map() };
    const view = {
      eventCount: 4,
      getState(key) {
        seenKey = key;
        return { value: fold, meta: { seq: 4 } };
      },
      evaluateState(definition) {
        evaluateStateCalls += 1;
        return definition.init();
      },
    };
    const agent = await host.createAgentAsync('a1', {
      readonlyView: view,
      readEvents: async () => {
        readEventsCalls += 1;
        return [];
      },
    });
    assert.equal(seenKey, 'tool-governance:loaded');
    assert.equal(evaluateStateCalls, 0);
    assert.equal(readEventsCalls, 0);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], []);
    const again = await loader(host, agent).execute({ names: ['workflow', 'web_fetch'] }, { agent });
    assert.deepEqual(again.alreadyLoaded.sort(), ['web_fetch', 'workflow']);
    host.disposePlugin();
    assert.equal(released, 1);
  } finally {
    host.dispose();
  }
});

test('sessionData read failures fall back to evaluateState and event readers', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    let evaluateCalls = 0;
    const fold = { loaded: new Set(['workflow']), unexpandedArgs: [], pendingCalls: new Map() };
    await host.createAgentAsync('a1', {
      readonlyView: {
        getState: () => ({ error: new Error('state unavailable') }),
        evaluateState: () => {
          evaluateCalls += 1;
          return fold;
        },
      },
    });
    assert.equal(evaluateCalls, 1);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['web_fetch']);

    // getState present but malformed: event replay still restores.
    let readEventsCalls = 0;
    await host.createAgentAsync('a2', {
      readonlyView: { getState: () => ({ value: { broken: true } }) },
      readEvents: async () => {
        readEventsCalls += 1;
        return [{
          type: 'tool/ptc-dispatch',
          data: {
            name: 'tg_load_tools',
            isError: false,
            content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['web_fetch'] }) }],
          },
        }];
      },
    });
    assert.equal(readEventsCalls, 1);
    assert.deepEqual([...(host.denyByAgent.get('a2') ?? [])], ['workflow']);
  } finally {
    host.dispose();
  }
});

test('a failing sessionData registration degrades silently and leaves event replay working', async () => {
  const host = makeHost({
    sessionData: {
      register() {
        throw new Error('declaration conflict');
      },
    },
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1', {
      readEvents: async () => [{
        type: 'tool/ptc-dispatch',
        data: {
          name: 'tg_load_tools',
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['workflow'] }) }],
        },
      }],
    });
    const again = await loader(host, agent).execute({ names: ['workflow'] }, { agent });
    assert.deepEqual(again.alreadyLoaded, ['workflow']);
  } finally {
    host.dispose();
  }
});

/** Minimal capability-compatible auxiliaryModel service for integration tests. */
function makeFakeAuxiliaryModel() {
  const calls = {
    register: [],
    preferences: [],
    select: [],
    registerDisposers: [],
    preferenceDisposers: [],
    checkDeclaration: [],
  };
  const service = {
    fail: false,
    checkDeclaration(descriptor) {
      calls.checkDeclaration.push(descriptor);
    },
    register(descriptor) {
      calls.register.push(descriptor);
      return () => {
        calls.registerDisposers.push(descriptor.id);
      };
    },
    registerPreference(task, read) {
      calls.preferences.push({ task, value: read() });
      return () => {
        calls.preferenceDisposers.push(task);
      };
    },
    async select(descriptor, warn, primary, signal) {
      calls.select.push({ descriptor, primary });
      if (service.fail) throw new Error('auxiliary model unavailable');
      return { route: { provider: 'aux', model: 'aux-flash' }, configure() {} };
    },
  };
  return { service, calls };
}

test('draftPlan follows the DSH auxiliary model when no saved or configured route exists', async () => {
  const host = makeHost();
  try {
    apply(host.ctx, {});
    const aux = makeFakeAuxiliaryModel();
    const fakeLlm = {
      isModelInCatalog: async () => true,
      async *stream() {
        yield { type: 'text-delta', index: 0, text: '{}' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
    const profileSelection = { provider: 'deepseek', model: 'deepseek-chat' };
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'llm'
      ? fakeLlm
      : name === 'agentDefaultModel'
        ? { currentSelection: () => profileSelection }
        : name === 'auxiliaryModel'
          ? aux.service
          : originalGet(name));
    const route = host.routes[0];

    const listed = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/summaries'), listed);
    assert.equal(listed.status, 200);
    const body = JSON.parse(listed.body);
    assert.equal(body.draft.enabled, true);
    assert.equal(body.draft.source, 'auxiliary');
    assert.equal(body.draft.provider, 'aux');
    assert.equal(body.draft.model, 'aux-flash');
    assert.equal(aux.calls.register.length, 1);
    assert.equal(aux.calls.register[0].id, 'tool-governance-draft');
    assert.equal(aux.calls.register[0].settingsNs, 'auxiliary-model-tool-governance-draft');
    assert.equal(aux.calls.register[0].defaultModel, 'auxiliary');
    assert.equal(aux.calls.register[0].defaultEffort, 'lowest');
    assert.deepEqual(aux.calls.preferences, []);
    assert.deepEqual(aux.calls.select[0].primary, profileSelection);

    // A saved panel route wins over the auxiliary model and skips selection.
    const saved = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { provider: 'openai', model: 'gpt-5' }),
      saved,
    );
    assert.equal(saved.status, 200);
    assert.equal(JSON.parse(saved.body).draft.source, 'saved');
    assert.equal(aux.calls.select.length, 1);

    // Reset falls back to the auxiliary model again.
    const reset = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { reset: true }), reset);
    assert.equal(JSON.parse(reset.body).draft.source, 'auxiliary');
    assert.equal(aux.calls.select.length, 2);

    // Auxiliary failure degrades to the profile default.
    aux.service.fail = true;
    const fallback = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { reset: true }), fallback);
    assert.equal(JSON.parse(fallback.body).draft.source, 'profile');
    assert.equal(JSON.parse(fallback.body).draft.provider, 'deepseek');

    host.disposePlugin();
    assert.deepEqual(aux.calls.registerDisposers, ['tool-governance-draft']);
    assert.deepEqual(aux.calls.preferenceDisposers, []);
  } finally {
    host.dispose();
  }
});

test('plugin-configured drafting route still wins over the auxiliary model', async () => {
  const host = makeHost();
  try {
    apply(host.ctx, { draftProvider: 'cfg', draftModel: 'cfg-model' });
    const aux = makeFakeAuxiliaryModel();
    const fakeLlm = { async *stream() {} };
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'llm'
      ? fakeLlm
      : name === 'auxiliaryModel'
        ? aux.service
        : originalGet(name));
    const listed = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/summaries'), listed);
    const body = JSON.parse(listed.body);
    assert.equal(body.draft.source, 'config');
    assert.equal(body.draft.provider, 'cfg');
    assert.equal(body.draft.model, 'cfg-model');
    assert.equal(aux.calls.select.length, 0);
    assert.equal(aux.calls.register.length, 0);
  } finally {
    host.dispose();
  }
});


test('a preset left at passthrough keeps no loader while another preset is governed', async () => {
  const host = makeHost({
    preset: 'minimal',
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('m1');
    assert.equal(host.loaderFor(agent), undefined);
    assert.deepEqual(host.visibleNames(agent), ['bash', 'edit', 'read', 'subagent', 'web_fetch', 'workflow']);
    assert.equal(host.denyByAgent.has('m1'), false);
  } finally {
    host.dispose();
  }
});

test('governance masks deferred and disabled tools and advertises the catalog', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', bash: 'disabled' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual(host.visibleNames(agent), ['edit', 'read', 'subagent', 'tg_load_tools', 'web_fetch']);
    const catalog = host.catalog(agent);
    assert.match(catalog, /workflow/);
    assert.doesNotMatch(catalog, /bash/);
  } finally {
    host.dispose();
  }
});

test('governance defaults to fork-only: governs seeded forks and leaves independent spawns untouched', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const child = await host.createAgentAsync('child', { origin: 'subagent', depth: 1 });
    assert.equal(host.denyByAgent.has('child'), false);
    assert.equal(host.catalog(child), '');
    // Independent spawns are untouched under default `fork-only`, so they keep
    // the static section for tools they can still call — withdrawal must not leak.
    const out = await host.assemble({ sections: [{ name: 'tool:workflow', text: 'workflow rules' }] });
    assert.equal(out.sections[0].text, 'workflow rules');

    // A seeded fork inherits governance by default even when `subagents` is omitted.
    const fork = await host.createAgentAsync('fork', { origin: 'subagent', depth: 1, seeded: true, events: [] });
    assert.deepEqual([...(host.denyByAgent.get('fork') ?? [])], ['workflow']);
    assert.match(host.catalog(fork), /workflow/);
  } finally {
    host.dispose();
  }
});

test('governance fork-only governs seeded forks and leaves independent subagents untouched', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', subagents: 'fork-only', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const main = await host.createAgentAsync('main', { events: [] });
    const fork = await host.createAgentAsync('fork', { origin: 'subagent', depth: 1, seeded: true, events: [] });
    assert.deepEqual([...(host.denyByAgent.get('main') ?? [])], ['workflow']);
    assert.deepEqual([...(host.denyByAgent.get('fork') ?? [])], ['workflow']);
    // The last registered catalog section belongs to the newest Agent; check
    // the fork's own section before creating the spawn below.
    assert.match(host.catalog(fork), /workflow/);
    assert.notEqual(host.loaderFor(fork), undefined);
    const spawn = await host.createAgentAsync('spawn', { origin: 'subagent', depth: 1, events: [] });
    assert.equal(host.denyByAgent.has('spawn'), false);
    assert.equal(host.catalog(spawn), '');
    assert.equal(host.loaderFor(spawn), undefined);
  } finally {
    host.dispose();
  }
});

test('governance all masks independent subagents and the main session alike', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', subagents: 'all', tools: { workflow: 'deferred', bash: 'disabled' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const main = await host.createAgentAsync('main', { events: [] });
    const spawn = await host.createAgentAsync('spawn', { origin: 'subagent', depth: 1, events: [] });
    assert.deepEqual([...(host.denyByAgent.get('spawn') ?? [])], ['bash', 'workflow']);
    assert.deepEqual([...(host.denyByAgent.get('main') ?? [])], ['bash', 'workflow']);
    assert.equal(host.visibleNames(spawn).includes('bash'), false);
    assert.match(host.catalog(spawn), /workflow/);
    assert.doesNotMatch(host.catalog(spawn), /bash/);
    assert.notEqual(host.loaderFor(spawn), undefined);
    // A disabled tool stays permanently unreachable for a governed subagent.
    const refused = await loader(host, spawn).execute({ names: ['bash'] }, { agent: spawn });
    assert.deepEqual(refused.rejected, [{ name: 'bash', reason: 'disabled' }]);
  } finally {
    host.dispose();
  }
});

test('a fork keeps the loaded set its seed already unlocked', async () => {
  // `subagent_fork` replays the parent's completed-turn prefix, so a tool the
  // parent unlocked earlier is already present in the child's event log and
  // must not be masked again — that would break the shared prompt prefix.
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', subagents: 'fork-only', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const fork = await host.createAgentAsync('fork', {
      origin: 'subagent',
      depth: 1,
      seeded: true,
      events: [{
        type: 'tool/call',
        data: { callId: 'c1', name: 'tg_load_tools', arguments: { names: ['workflow'] } },
      }, {
        type: 'tool/result',
        data: { message: { isError: false, source: { callId: 'c1' } } },
      }],
    });
    assert.deepEqual([...(host.denyByAgent.get('fork') ?? [])], []);
    const again = await loader(host, fork).execute({ names: ['workflow'] }, { agent: fork });
    assert.deepEqual(again.alreadyLoaded, ['workflow']);
  } finally {
    host.dispose();
  }
});

test('the loaded-state fallback is written atomically and skips subagents', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', subagents: 'fork-only', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const stateFile = join(host.dir, 'tool-governance-state.json');
    const fork = await host.createAgentAsync('fork', { origin: 'subagent', depth: 1, seeded: true, events: [] });
    const inFork = await loader(host, fork).execute({ names: ['workflow'] }, { agent: fork });
    assert.deepEqual(inFork.loaded, ['workflow']);
    // A short-lived child must not grow the shared file or race on rewrite.
    assert.equal(existsSync(stateFile), false);
    assert.equal(existsSync(`${stateFile}.tmp.${process.pid}`), false);

    const main = await host.createAgentAsync('main', { events: [] });
    const inMain = await loader(host, main).execute({ names: ['workflow'] }, { agent: main });
    assert.deepEqual(inMain.loaded, ['workflow']);
    assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')), { 'session-main': ['workflow'] });
    assert.equal(existsSync(`${stateFile}.tmp.${process.pid}`), false);
  } finally {
    host.dispose();
  }
});

test('GET /state splits active main and subagent counts and follows the subagent scope', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', subagents: 'fork-only', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('main', { events: [] });
    await host.createAgentAsync('child', { origin: 'subagent', depth: 1, events: [] });
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const body = JSON.parse(response.body);
    const entry = body.presets.find(preset => preset.id === 'standard');
    assert.equal(entry.subagents, 'fork-only');
    assert.equal(entry.activeAgents, 2);
    assert.equal(entry.activeMainAgents, 1);
    assert.equal(entry.activeSubagents, 1);
    assert.equal(body.activeAgents, 2);
    assert.equal(body.activeMainAgents, 1);
    assert.equal(body.activeSubagents, 1);
    // The main session is masked, so the deferred row is live.
    assert.equal(entry.rows.find(row => row.name === 'workflow').active, true);
  } finally {
    host.dispose();
  }
});

test('deferredActive is false when only ungoverned subagents are running', async () => {
  const skipped = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', subagents: 'fork-only', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    apply(skipped.ctx, {});
    await skipped.createAgentAsync('child', { origin: 'subagent', depth: 1, events: [] });
    const response = fakeResponse();
    await skipped.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const entry = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    assert.equal(entry.activeMainAgents, 0);
    assert.equal(entry.activeSubagents, 1);
    assert.equal(entry.rows.find(row => row.name === 'workflow').active, false);
  } finally {
    skipped.dispose();
  }

  // Under `all` the same child is governed, so the row becomes live again.
  const all = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', subagents: 'all', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    apply(all.ctx, {});
    await all.createAgentAsync('child', { origin: 'subagent', depth: 1, events: [] });
    const response = fakeResponse();
    await all.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const entry = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    assert.equal(entry.rows.find(row => row.name === 'workflow').active, true);
  } finally {
    all.dispose();
  }

  // With no live Agent the row reflects the configured state and stays live,
  // so a freshly configured preset is not reported as "not active yet".
  const idle = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', subagents: 'fork-only', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    apply(idle.ctx, {});
    const response = fakeResponse();
    await idle.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const body = JSON.parse(response.body);
    const entry = body.presets.find(preset => preset.id === 'standard');
    assert.equal(entry.activeAgents, 0);
    assert.equal(body.activeAgents, 0);
    assert.equal(entry.rows.find(row => row.name === 'workflow').active, true);
  } finally {
    idle.dispose();
  }
});

test('a tools/change event never un-masks a deferred preset-scope tool', async () => {
  // Our own restrict() removes the tool from the Agent view. If the recompute
  // treated "absent from the view" as "removed from the preset", every unrelated
  // tools/change would silently drop the mask; the ever-visible record prevents
  // that while still letting a never-seen name count as stale.
  const host = makeHost({
    presetScoped: true,
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const before = host.catalog(agent);
    host.emit('tools/change');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['workflow']);
    assert.equal(host.visibleNames(agent).includes('workflow'), false);
    assert.equal(host.catalog(agent), before);
  } finally {
    host.dispose();
  }
});

test('the catalog text survives a description refresh on tools/change', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const before = host.catalog(agent);
    assert.match(before, /workflow/);
    host.definitions.get('workflow').description = 'a rewritten description that must not reach the catalog';
    host.emit('tools/change');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(host.catalog(agent), before);
  } finally {
    host.dispose();
  }
});

test('the loader unlocks a deferred tool and the catalog text stays identical', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const before = host.catalog(agent);
    assert.equal(host.visibleNames(agent).includes('workflow'), false);
    const result = await loader(host, agent).execute({ clusters: ['multi-agent'] }, { agent });
    assert.equal(result.ok, true);
    // Only the folded tool is loadable; `subagent` already sits in the set, so
    // the cluster expands to the deferred member alone.
    assert.deepEqual(result.loaded, ['workflow']);
    assert.deepEqual(result.alreadyLoaded, []);
    assert.equal(host.visibleNames(agent).includes('workflow'), true);
    assert.equal(host.catalog(agent), before);
    const again = await loader(host, agent).execute({ names: ['workflow'] }, { agent });
    assert.deepEqual(again.alreadyLoaded, ['workflow']);
  } finally {
    host.dispose();
  }
});

test('agent-layer tools stay visible even when the same name is configured deferred', async () => {
  const host = makeHost({
    ownLayer: ['workflow'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['workflow']);
    assert.equal(host.visibleNames(agent).includes('workflow'), true);
  } finally {
    host.dispose();
  }
});

test('a tool withheld by an upstream disclosure source is not masked again', async () => {
  const host = makeHost({
    hideFromAgent: ['workflow'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(host.denyByAgent.has('a1'), false);
    assert.equal(host.catalog(agent).includes('workflow'), false);
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const standard = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    assert.equal(standard.rows.find(row => row.name === 'workflow').upstream, true);
  } finally {
    host.dispose();
  }
});

test('an unconfigured tool withheld from the preset scope is reported as upstream, not resident', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'univer_execute'],
    scopeHidden: ['univer_execute'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: {} } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(host.denyByAgent.has('a1'), false);
    assert.equal(host.catalog(agent).includes('univer_execute'), false);
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const standard = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    const row = standard.rows.find(entry => entry.name === 'univer_execute');
    assert.equal(row.upstream, true);
    assert.equal(row.state, 'resident');
    assert.equal(row.configured, false);
    assert.ok(standard.metrics.upstreamChars > 0);
    // Every row lands in exactly one bucket, so the four add up to the total.
    assert.equal(
      standard.metrics.residentChars + standard.metrics.deferredChars + standard.metrics.disabledChars + standard.metrics.upstreamChars,
      standard.metrics.totalChars,
    );
  } finally {
    host.dispose();
  }
});

test('an upstream-managed tool configured as deferred is marked upstream and left unmasked', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'univer_execute'],
    scopeHidden: ['univer_execute'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { univer_execute: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const standard = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    const row = standard.rows.find(entry => entry.name === 'univer_execute');
    assert.equal(row.upstream, true);
    assert.equal(host.denyByAgent.get('a1')?.has('univer_execute') ?? false, false);
  } finally {
    host.dispose();
  }
});

test('a subagent toolFilter hiding a tool does not mark the preset row as upstream when deferred', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'browser_click'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', subagents: 'all', tools: {} } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('main');
    await host.createAgentAsync('sub', { origin: 'subagent', depth: 1, hideTools: ['browser_click'] });

    const beforeRes = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), beforeRes);
    const beforeRow = JSON.parse(beforeRes.body).presets.find(p => p.id === 'standard').rows.find(r => r.name === 'browser_click');
    assert.equal(beforeRow.upstream, false);
    assert.equal(beforeRow.state, 'resident');

    const putRes = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', {
        mode: 'governance',
        subagents: 'all',
        tools: { browser_click: 'deferred' },
      }),
      putRes,
    );
    assert.equal(putRes.status, 200);

    const afterRes = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), afterRes);
    const afterRow = JSON.parse(afterRes.body).presets.find(p => p.id === 'standard').rows.find(r => r.name === 'browser_click');
    assert.equal(afterRow.upstream, false);
    assert.equal(afterRow.state, 'deferred');
    assert.equal(afterRow.active, true);
    assert.equal(host.denyByAgent.get('main')?.has('browser_click') ?? false, true);
  } finally {
    host.dispose();
  }
});

test('multiple main agents intersect upstreamHidden so one narrow agent does not pollute the preset', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'browser_click'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { browser_click: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('main-full');
    await host.createAgentAsync('main-narrow', { hideTools: ['browser_click'] });

    const res = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), res);
    const row = JSON.parse(res.body).presets.find(p => p.id === 'standard').rows.find(r => r.name === 'browser_click');
    assert.equal(row.upstream, false);
    assert.equal(row.state, 'deferred');
    assert.equal(host.denyByAgent.get('main-full')?.has('browser_click') ?? false, true);
  } finally {
    host.dispose();
  }
});

test('multiple main agents all hiding a tool still report it as upstream via intersection', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'browser_click'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: {} } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('main-1', { hideTools: ['browser_click'] });
    await host.createAgentAsync('main-2', { hideTools: ['browser_click'] });

    const res = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), res);
    const row = JSON.parse(res.body).presets.find(p => p.id === 'standard').rows.find(r => r.name === 'browser_click');
    assert.equal(row.upstream, true);
  } finally {
    host.dispose();
  }
});

test('a subagent toolFilter hiding a tool does not block enabling slim via PUT /presets/:id', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'browser_click'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', subagents: 'all', tools: {} } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('main');
    await host.createAgentAsync('sub', { origin: 'subagent', depth: 1, hideTools: ['browser_click'] });

    const slimRes = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/slim-descriptions', {
        entries: { browser_click: '点击页面元素' },
      }),
      slimRes,
    );
    assert.equal(slimRes.status, 200);

    const putRes = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', {
        mode: 'governance',
        subagents: 'all',
        tools: { browser_click: 'slim' },
      }),
      putRes,
    );
    assert.equal(putRes.status, 200);
  } finally {
    host.dispose();
  }
});

test('an agent-level upstream-hidden tool stays upstream across resident, disabled, and slim gate', async () => {
  const host = makeHost({
    hideFromAgent: ['workflow'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: {} } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');

    const res = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), res);
    const row = JSON.parse(res.body).presets.find(p => p.id === 'standard').rows.find(r => r.name === 'workflow');
    assert.equal(row.upstream, true);
    assert.equal(row.state, 'resident');

    // Disabling an agent-level upstream tool must keep upstream: true after reconcile.
    const disableRes = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', {
        mode: 'governance',
        tools: { workflow: 'disabled' },
      }),
      disableRes,
    );
    assert.equal(disableRes.status, 200);
    const afterDisable = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), afterDisable);
    const disabledRow = JSON.parse(afterDisable.body).presets.find(p => p.id === 'standard').rows.find(r => r.name === 'workflow');
    assert.equal(disabledRow.upstream, true);
    assert.equal(disabledRow.state, 'disabled');

    // Enabling slim on an agent-level upstream tool must be rejected as upstream.
    const slimPutRes = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', {
        mode: 'governance',
        tools: { workflow: 'slim' },
      }),
      slimPutRes,
    );
    assert.equal(slimPutRes.status, 400);
    assert.match(slimPutRes.body, /upstream/);
  } finally {
    host.dispose();
  }
});

test('the loader supports partial success and rejects unknown, disabled, and reserved names', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { bash: 'disabled', read: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const result = await loader(host, agent).execute({ names: ['read', 'ghost'] }, { agent });
    assert.equal(result.ok, false);
    assert.deepEqual(result.loaded, ['read']);
    assert.equal(result.rejected.length, 1);
    assert.equal(result.rejected[0].name, 'ghost');
    assert.equal(result.rejected[0].reason, 'unknown');
    assert.equal(host.visibleNames(agent).includes('read'), true);
    const disabled = await loader(host, agent).execute({ names: ['bash'] }, { agent });
    assert.deepEqual(disabled.rejected, [{ name: 'bash', reason: 'disabled' }]);
    const reserved = await loader(host, agent).execute({ names: ['run_code'] }, { agent });
    assert.deepEqual(reserved.rejected, [{ name: 'run_code', reason: 'reserved' }]);
  } finally {
    host.dispose();
  }
});

test('PTC governance denies configured bindings and never the program entry', async () => {
  const host = makeHost({
    kind: 'ptc',
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', bash: 'disabled' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const deny = [...(host.denyByAgent.get('a1') ?? [])].sort();
    assert.deepEqual(deny, ['bash', 'workflow']);
    assert.equal(deny.includes('run_code'), false);
    // The mask is what a PTC program feels: the deferred and disabled names
    // have no binding, every other preset binding still resolves, and the
    // program entry itself is always bindable.
    assert.deepEqual(host.bindingsOf(agent), ['edit', 'read', 'run_code', 'subagent', 'web_fetch']);
    // Loading the deferred tool restores its binding; the disabled one stays refused.
    const loaded = await loader(host, agent).execute({ names: ['workflow'] }, { agent });
    assert.deepEqual(loaded.loaded, ['workflow']);
    assert.deepEqual(host.bindingsOf(agent), ['edit', 'read', 'run_code', 'subagent', 'web_fetch', 'workflow']);
    const refused = await loader(host, agent).execute({ names: ['bash'] }, { agent });
    assert.deepEqual(refused.rejected, [{ name: 'bash', reason: 'disabled' }]);
    assert.equal(host.bindingsOf(agent).includes('bash'), false);
  } finally {
    host.dispose();
  }
});

test('preset-only keeps the preset view and the explicit allow-list', async () => {
  const host = makeHost({
    preset: 'minimal',
    presetExtra: ['preset_only_tool'],
    policy: {
      schemaVersion: 1,
      presets: { minimal: { mode: 'preset-only', keep: ['edit', 'read'], keepPrefixes: ['web_'] } },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])].sort(), ['bash', 'subagent', 'workflow']);
    const assembly = {
      sections: [
        { name: 'tool:bash', text: 'bash docs' },
        { name: 'tool:read', text: 'read docs' },
        { name: 'persona', text: 'x' },
      ],
    };
    const result = await host.assemble(assembly);
    // `bash` is denied, so its static prompt section must be withdrawn by an
    // empty text; removing it from the list would leave the committed text.
    assert.deepEqual(result.sections.map(section => section.name), ['tool:bash', 'tool:read', 'persona']);
    assert.equal(result.sections.find(section => section.name === 'tool:bash').text, '');
  } finally {
    host.dispose();
  }
});

test('preset-only isolates subagents even when governance would skip them', async () => {
  const host = makeHost({
    preset: 'minimal',
    presetExtra: ['preset_only_tool'],
    policy: {
      schemaVersion: 1,
      // The scope field is irrelevant here: isolation always covers every
      // subagent, so a `fork-only` value must not leave independent spawns open.
      presets: { minimal: { mode: 'preset-only', subagents: 'fork-only', keep: ['edit', 'read'], keepPrefixes: ['web_'] } },
    },
  });
  try {
    apply(host.ctx, {});
    const main = await host.createAgentAsync('main', { events: [] });
    const spawn = await host.createAgentAsync('spawn', { origin: 'subagent', depth: 1, events: [] });
    const expected = ['bash', 'subagent', 'workflow'];
    assert.deepEqual([...(host.denyByAgent.get('main') ?? [])].sort(), expected);
    assert.deepEqual([...(host.denyByAgent.get('spawn') ?? [])].sort(), expected);
    assert.equal(host.visibleNames(spawn).includes('workflow'), false);
    // preset-only never folds anything, so the catalog section stays empty.
    assert.equal(host.catalog(spawn), '');
  } finally {
    host.dispose();
  }
});

test('preset-only on a PTC root degrades to no mask instead of hiding preset bindings', async () => {
  const host = makeHost({
    kind: 'ptc',
    preset: 'minimal',
    policy: { schemaVersion: 1, presets: { minimal: { mode: 'preset-only' } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    assert.equal(host.denyByAgent.has('a1'), false);
  } finally {
    host.dispose();
  }
});

test('a narrower preset-scope view does not replace the Agent view seed', async () => {
  const host = makeHost({
    narrowScope: true,
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['workflow']);
    assert.equal(host.catalog(agent).includes('workflow'), true);
  } finally {
    host.dispose();
  }
});

test('a preset-scoped tool set is masked even when the scope lease is narrow', async () => {
  // The real web profile registers most tools in the preset scope, so the
  // unscoped view holds little more than the loader while a re-lease of the
  // running preset can come back collapsed to run_code.
  const host = makeHost({
    narrowScope: true,
    presetScoped: true,
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', bash: 'disabled' } } },
    },
  });
  try {
    apply(host.ctx, {});
    // Let the startup preset refresh finish first, as it does long before a
    // user opens a session in a live app.
    await new Promise(resolve => setTimeout(resolve, 30));
    const agent = await host.createAgentAsync('a1');
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['bash', 'workflow']);
    assert.deepEqual(host.visibleNames(agent), ['edit', 'read', 'subagent', 'tg_load_tools', 'web_fetch']);
    assert.equal(host.catalog(agent).includes('workflow'), true);
    assert.equal(host.catalog(agent).includes('bash'), false);
    host.emit('tools/change');
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['bash', 'workflow']);
  } finally {
    host.dispose();
  }
});

test('a preset scope lease failure still masks from the Agent view', async () => {
  const host = makeHost({
    acquireFails: true,
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['workflow']);
    assert.equal(host.catalog(agent).includes('workflow'), true);
  } finally {
    host.dispose();
  }
});

test('an Agent created before the plugin loaded is adopted and masked', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    const agent = host.createAgent('preexisting');
    assert.equal(host.denyByAgent.has('preexisting'), false);
    apply(host.ctx, {});
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual([...(host.denyByAgent.get('preexisting') ?? [])], ['workflow']);
    assert.equal(host.catalog(agent).includes('workflow'), true);
  } finally {
    host.dispose();
  }
});

test('GET /state reports presets, scan facts, and metrics', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    host.createAgent('a1');
    assert.equal(host.routes.length, 1);
    const route = host.routes[0];
    assert.equal(route.kind, 'prefix');
    assert.equal(route.path, '/api/plugins/tool-governance');
    assert.equal(route.auth, 'required');
    const response = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    assert.equal(response.status, 200);
    const body = JSON.parse(response.body);
    assert.equal(body.ok, true);
    assert.equal(body.policy.presets.standard.mode, 'governance');
    const standard = body.presets.find(preset => preset.id === 'standard');
    assert.equal(standard.mode, 'governance');
    assert.equal(standard.rows.find(row => row.name === 'workflow').state, 'deferred');
    assert.equal(standard.metrics.totalChars > 0, true);
  } finally {
    host.dispose();
  }
});

test('PUT /presets/:id validates and persists; unknown preset is 404', async () => {
  const host = makeHost();
  try {
    apply(host.ctx, {});
    const route = host.routes[0];
    const response = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', {
        mode: 'governance',
        tools: { workflow: 'deferred' },
        keep: ['read', 'read'],
        keepPrefixes: [],
      }),
      response,
    );
    assert.equal(response.status, 200);
    const saved = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
    assert.deepEqual(saved.presets.standard.tools, { workflow: 'deferred' });
    assert.deepEqual(saved.presets.standard.keep, ['read']);
    assert.equal(host.definitions.has('tg_load_tools'), false);
    const agent = await host.createAgentAsync('after-save');
    assert.equal(host.loaderFor(agent) !== undefined, true);

    const missing = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/presets/ghost', { mode: 'passthrough' }), missing);
    assert.equal(missing.status, 404);

    const wrongMethod = fakeResponse();
    await route.handler(fakeRequest('DELETE', '/api/plugins/tool-governance/presets/standard'), wrongMethod);
    assert.equal(wrongMethod.status, 405);

    const badMode = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', { mode: 'nonsense' }), badMode);
    assert.equal(badMode.status, 400);
    const badState = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', { mode: 'governance', tools: { workflow: 'maybe' } }),
      badState,
    );
    assert.equal(badState.status, 400);
    for (const bad of ['children', 'skip']) {
      const badScope = fakeResponse();
      await route.handler(
        fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', { mode: 'governance', subagents: bad }),
        badScope,
      );
      assert.equal(badScope.status, 400);
    }
    assert.deepEqual(JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8')).presets.standard.tools, { workflow: 'deferred' });

    // A valid scope persists and survives a later clean-stale rewrite.
    const scoped = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', {
        mode: 'governance',
        subagents: 'all',
        // `ghost_tool` is not in the preset scope, so clean-stale really
        // rewrites the preset instead of returning early with `removed === 0`.
        tools: { workflow: 'deferred', ghost_tool: 'deferred' },
        keep: ['read'],
        keepPrefixes: [],
      }),
      scoped,
    );
    assert.equal(scoped.status, 200);
    assert.equal(JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8')).presets.standard.subagents, 'all');
    const clean = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/presets/standard/clean-stale'), clean);
    assert.equal(clean.status, 200);
    const cleaned = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8')).presets.standard;
    assert.equal(cleaned.subagents, 'all');
    assert.equal(Object.hasOwn(cleaned.tools, 'ghost_tool'), false);

    const unknownPath = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/other'), unknownPath);
    assert.equal(unknownPath.status, 404);
  } finally {
    host.dispose();
  }
});

test('PUT /summaries persists overrides, freezes live catalogs, and restores the factory text', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const route = host.routes[0];
    const before = host.catalog(agent);
    assert.equal(before.includes('自定义目录摘要'), false);

    const saved = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { entries: { workflow: '自定义目录摘要' } }),
      saved,
    );
    assert.equal(saved.status, 200);
    const savedBody = JSON.parse(saved.body);
    assert.equal(savedBody.count, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(host.dir, 'tool-governance-summaries.json'), 'utf8')).entries, { workflow: '自定义目录摘要' });
    // A live session keeps the override table it was attached with: saving is
    // not allowed to rewrite a committed system-prompt section mid-session.
    assert.equal(host.catalog(agent).includes('自定义目录摘要'), false);
    // The saved table applies to the next Agent, without touching tools.
    const later = await host.createAgentAsync('a2');
    assert.equal(host.catalog(later).includes('自定义目录摘要'), true);

    const readBack = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/summaries'), readBack);
    assert.deepEqual(JSON.parse(readBack.body).entries, { workflow: '自定义目录摘要' });

    // Saving merges into the shared table: an entry for another tool (or
    // another preset) must survive.
    const merged = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { entries: { read_pdf: '解析 PDF' } }),
      merged,
    );
    assert.equal(merged.status, 200);
    assert.deepEqual(JSON.parse(readFileSync(join(host.dir, 'tool-governance-summaries.json'), 'utf8')).entries, {
      workflow: '自定义目录摘要',
      read_pdf: '解析 PDF',
    });

    // The explicit remove list deletes one key without touching the rest.
    const removed = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { remove: ['read_pdf'] }),
      removed,
    );
    assert.equal(removed.status, 200);
    assert.deepEqual(JSON.parse(readFileSync(join(host.dir, 'tool-governance-summaries.json'), 'utf8')).entries, {
      workflow: '自定义目录摘要',
    });

    const badBody = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { entries: { workflow: 7 } }), badBody);
    assert.equal(badBody.status, 400);
    const missingMap = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/summaries', {}), missingMap);
    assert.equal(missingMap.status, 400);
    const tooLong = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { entries: { workflow: 'x'.repeat(200) } }), tooLong);
    assert.equal(tooLong.status, 400);

    const tooWide = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { entries: { workflow: '😀'.repeat(121) } }),
      tooWide,
    );
    assert.equal(tooWide.status, 400);

    const atLimit = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { entries: { workflow: '😀'.repeat(120) } }),
      atLimit,
    );
    assert.equal(atLimit.status, 200);
    assert.equal(Array.from(JSON.parse(atLimit.body).entries.workflow).length, 120);

    const cleared = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { entries: {}, remove: ['workflow'] }),
      cleared,
    );
    assert.equal(cleared.status, 200);
    assert.equal(existsSync(join(host.dir, 'tool-governance-summaries.json')), false);
    assert.equal(host.catalog(agent).includes('自定义目录摘要'), false);
    const afterClear = await host.createAgentAsync('a3');
    assert.equal(host.catalog(afterClear).includes('自定义目录摘要'), false);
  } finally {
    host.dispose();
  }
});

test('/state rows carry the factory summary even when a local override exists', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const route = host.routes[0];

    const readRow = async () => {
      const response = fakeResponse();
      await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
      assert.equal(response.status, 200);
      const standard = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
      return standard.rows.find(row => row.name === 'workflow');
    };

    const before = await readRow();
    assert.equal(before.summary, 'desc of workflow');

    // The panel renders the effective catalog text from /state.
    const previewResponse = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), previewResponse);
    const preview = JSON.parse(previewResponse.body).presets.find(preset => preset.id === 'standard');
    assert.equal(typeof preview.catalog.text, 'string');
    assert.equal(preview.catalog.text.includes('workflow'), true);
    assert.equal(preview.catalog.chars, Array.from(preview.catalog.text).length);

    const saved = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { entries: { workflow: '自定义目录摘要' } }),
      saved,
    );
    assert.equal(saved.status, 200);
    // The live Agent stays frozen; the panel preview reads the saved table.
    assert.equal(host.catalog(agent).includes('自定义目录摘要'), false);
    const previewAfterResponse = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), previewAfterResponse);
    const previewAfterRaw = JSON.parse(previewAfterResponse.body);
    const previewAfter = previewAfterRaw.presets.find(preset => preset.id === 'standard');
    assert.equal(previewAfter.catalog.text.includes('自定义目录摘要'), true);
    // The panel tool-list sub-line reads the saved override table from /state;
    // the factory summary on the row stays intact as the cleared-override fallback.
    assert.deepEqual(previewAfterRaw.summaries, { entries: { workflow: '自定义目录摘要' } });

    // The panel needs the factory text as the fallback for a cleared override,
    // so the local table must not leak into the row summary.
    const after = await readRow();
    assert.equal(after.summary, 'desc of workflow');
  } finally {
    host.dispose();
  }
});

test('GET /summaries reports source none when no drafting route exists', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/summaries'), response);
    assert.equal(response.status, 200);
    const draft = JSON.parse(response.body).draft;
    assert.equal(draft.enabled, false);
    assert.equal(draft.source, 'none');
  } finally {
    host.dispose();
  }
});

test('PUT /draft-route refuses to save when the catalog is empty', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const route = host.routes[0];
    const originalGet = host.ctx.get;
    // No isModelInCatalog: the fallback path consults the provider catalog.
    host.ctx.get = name => (name === 'llm'
      ? { listProviders: async () => [], listModels: async () => [] }
      : originalGet(name));

    const response = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { provider: 'openai', model: 'gpt-5' }),
      response,
    );
    assert.equal(response.status, 400);
    assert.equal(existsSync(join(host.dir, 'tool-governance-draft.json')), false);
  } finally {
    host.dispose();
  }
});

test('POST /summaries/draft refuses without a model route and drafts with one', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const route = host.routes[0];

    // No llm service and no default selection: the panel must stay honest.
    const refused = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }), refused);
    assert.equal(refused.status, 501);
    assert.equal(typeof JSON.parse(refused.body).reason, 'string');

    const captured = [];
    const fakeLlm = {
      async *stream(options) {
        captured.push(options);
        yield { type: 'text-delta', index: 0, text: '{"workflow": "编排多代理流程。"}' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
    const originalGet = host.ctx.get;
    host.ctx.get = name => name === 'llm'
      ? fakeLlm
      : name === 'agentDefaultModel'
        ? { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
        : originalGet(name);

    const drawn = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }), drawn);
    assert.equal(drawn.status, 200);
    const body = JSON.parse(drawn.body);
    assert.deepEqual(body.drafts, { workflow: '编排多代理流程' });
    assert.equal(body.model.provider, 'deepseek');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].provider, 'deepseek');
    // The default tier sets the prompt range and the output budget together.
    assert.equal(body.lengthTier, 'standard');
    assert.equal(captured[0].maxTokens, 1600);
    assert.match(captured[0].system, /at most 60 characters/u);
    // Drafts are candidates only: nothing is written before an explicit save.
    assert.equal(existsSync(join(host.dir, 'tool-governance-summaries.json')), false);

    const empty = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { names: [] }), empty);
    assert.equal(empty.status, 400);

    const tooMany = fakeResponse();
    await route.handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { names: Array.from({ length: 25 }, (_, index) => `t${index}`) }),
      tooMany,
    );
    assert.equal(tooMany.status, 400);

    const readBack = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/summaries'), readBack);
    assert.equal(JSON.parse(readBack.body).draft.enabled, true);
  } finally {
    host.dispose();
  }
});

test('a reply that spent its budget thinking is retried once with thinking off', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const route = host.routes[0];
    const attempts = [];
    const fakeLlm = {
      async *stream(options) {
        attempts.push(options);
        if (attempts.length === 1) {
          yield { type: 'reasoning-delta', index: 0, text: '先想一下'.repeat(40) };
          yield { type: 'finish', reason: { kind: 'max-tokens' } };
          return;
        }
        yield { type: 'text-delta', index: 0, text: '{"workflow": "编排多代理流程。"}' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'llm'
      ? fakeLlm
      : name === 'agentDefaultModel'
        ? { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
        : originalGet(name));

    const response = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }), response);
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(response.body).drafts, { workflow: '编排多代理流程' });
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].reasoningEffort, undefined);
    assert.equal(attempts[1].reasoningEffort, 'off');
  } finally {
    host.dispose();
  }
});

test('an empty reply reports the finish reason instead of a bare JSON error', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const route = host.routes[0];
    const fakeLlm = {
      async *stream() {
        yield { type: 'reasoning-delta', index: 0, text: '思考'.repeat(50) };
        yield { type: 'finish', reason: { kind: 'max-tokens' } };
      },
    };
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'llm'
      ? fakeLlm
      : name === 'agentDefaultModel'
        ? { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
        : originalGet(name));

    const response = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }), response);
    assert.equal(response.status, 502);
    const message = JSON.parse(response.body).error;
    assert.match(message, /no JSON object/u);
    assert.match(message, /max-tokens/u);
    assert.match(message, /reasoning 100 chars/u);
  } finally {
    host.dispose();
  }
});

test('PUT /draft-tier persists the tier, resizes the batch and survives a route reset', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const route = host.routes[0];
    const captured = [];
    const fakeLlm = {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
      isModelInCatalog: async () => true,
      async *stream(options) {
        captured.push(options);
        yield { type: 'text-delta', index: 0, text: '{"workflow": "编排多代理流程"}' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'llm'
      ? fakeLlm
      : name === 'agentDefaultModel'
        ? { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
        : originalGet(name));

    const firstRead = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/summaries'), firstRead);
    const firstDraft = JSON.parse(firstRead.body).draft;
    assert.equal(firstDraft.lengthTier, 'standard');
    assert.deepEqual(firstDraft.tiers.map(spec => spec.id), ['compact', 'standard', 'detailed']);

    const bad = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/draft-tier', { lengthTier: 'verbose' }), bad);
    assert.equal(bad.status, 400);
    assert.equal(existsSync(join(host.dir, 'tool-governance-draft.json')), false);

    const saved = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/draft-tier', { lengthTier: 'detailed' }), saved);
    assert.equal(saved.status, 200);
    const savedBody = JSON.parse(saved.body);
    assert.equal(savedBody.lengthTier, 'detailed');
    assert.equal(savedBody.spec.batch, 12);
    assert.equal(JSON.parse(readFileSync(join(host.dir, 'tool-governance-draft.json'), 'utf8')).lengthTier, 'detailed');

    // The per-request cap follows the tier: 13 names fit the standard shape but
    // not the detailed one.
    const tooMany = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', {
      names: Array.from({ length: 13 }, (_, index) => `t${index}`),
    }), tooMany);
    assert.equal(tooMany.status, 400);
    assert.match(JSON.parse(tooMany.body).error, /12/u);

    const drawn = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }), drawn);
    assert.equal(drawn.status, 200);
    assert.equal(captured[captured.length - 1].maxTokens, 3200);
    assert.match(captured[captured.length - 1].system, /at most 120 characters/u);
    assert.equal(JSON.parse(drawn.body).lengthTier, 'detailed');

    // Resetting the model keeps the tier: the two preferences are independent.
    const routeSaved = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { provider: 'deepseek', model: 'deepseek-chat' }), routeSaved);
    assert.equal(routeSaved.status, 200);
    const reset = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { reset: true }), reset);
    assert.equal(reset.status, 200);
    const resetBody = JSON.parse(reset.body);
    assert.equal(resetBody.draft.lengthTier, 'detailed');
    assert.equal(JSON.parse(readFileSync(join(host.dir, 'tool-governance-draft.json'), 'utf8')).route, undefined);
  } finally {
    host.dispose();
  }
});

test('PUT /draft-route saves the panel selection, overrides the profile default, and resets', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const route = host.routes[0];
    const captured = [];
    const fakeLlm = {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }, { id: 'openai', name: 'OpenAI' }],
      listModels: async id => (id === 'deepseek'
        ? [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }]
        : [{ id: 'gpt-5', name: 'GPT-5' }]),
      isModelInCatalog: async (provider, model) => (provider === 'deepseek' && model === 'deepseek-chat')
        || (provider === 'openai' && model === 'gpt-5'),
      async *stream(options) {
        captured.push(options);
        yield { type: 'text-delta', index: 0, text: '{"workflow": "编排多代理流程。"}' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'llm'
      ? fakeLlm
      : name === 'agentDefaultModel'
        ? { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
        : originalGet(name));

    // The panel receives the selectable groups and the effective source.
    const listed = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/summaries'), listed);
    assert.equal(listed.status, 200);
    const listedBody = JSON.parse(listed.body);
    assert.equal(listedBody.draft.enabled, true);
    assert.equal(listedBody.draft.source, 'profile');
    assert.deepEqual(listedBody.draft.options.groups.map(group => group.id), ['deepseek', 'openai']);

    // A model the profile does not advertise is refused.
    const unavailable = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { provider: 'openai', model: 'gpt-4' }),
      unavailable,
    );
    assert.equal(unavailable.status, 400);
    assert.equal(existsSync(join(host.dir, 'tool-governance-draft.json')), false);

    const saved = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { provider: 'openai', model: 'gpt-5' }),
      saved,
    );
    assert.equal(saved.status, 200);
    const savedBody = JSON.parse(saved.body);
    assert.equal(savedBody.draft.enabled, true);
    assert.equal(savedBody.draft.source, 'saved');
    assert.deepEqual(JSON.parse(readFileSync(join(host.dir, 'tool-governance-draft.json'), 'utf8')).route, {
      provider: 'openai',
      model: 'gpt-5',
    });

    // The saved route wins over the profile default for the next drafting pass.
    const drawn = fakeResponse();
    await route.handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }),
      drawn,
    );
    assert.equal(drawn.status, 200);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].provider, 'openai');
    assert.equal(captured[0].model, 'gpt-5');

    // Reset restores the profile default and removes the file.
    const reset = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { reset: true }), reset);
    assert.equal(reset.status, 200);
    assert.equal(JSON.parse(reset.body).draft.source, 'profile');
    assert.equal(existsSync(join(host.dir, 'tool-governance-draft.json')), false);

    const badBody = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/draft-route', { provider: 'openai' }), badBody);
    assert.equal(badBody.status, 400);
  } finally {
    host.dispose();
  }
});

test('a configured tool the preset never provides becomes stale without rewriting the policy', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', ghost: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');

    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const body = JSON.parse(response.body);
    const standard = body.presets.find(preset => preset.id === 'standard');
    assert.equal(standard.rows.find(row => row.name === 'ghost').stale, true);
    assert.equal(standard.rows.find(row => row.name === 'workflow').stale, false);
    const saved = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
    assert.deepEqual(saved.presets.standard.tools, { workflow: 'deferred', ghost: 'deferred' });

    const cleaned = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/presets/standard/clean-stale'), cleaned);
    const after = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
    assert.deepEqual(after.presets.standard.tools, { workflow: 'deferred' });
  } finally {
    host.dispose();
  }
});

test('a save whose deny set is unchanged does not rebuild the mask', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    // Uncommitted agent: policy edits take effect before the first model step.
    const uncommitted = await host.createAgentAsync('a1');
    assert.deepEqual(host.restrictCalls.at(-1).deny, ['workflow']);
    const baseline = host.restrictCalls.length;

    const same = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', { mode: 'governance', tools: { workflow: 'deferred' } }),
      same,
    );
    assert.equal(same.status, 200);
    assert.equal(host.restrictCalls.length, baseline);

    const changed = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } }),
      changed,
    );
    assert.equal(changed.status, 200);
    assert.equal(host.restrictCalls.length, baseline + 1);
    assert.deepEqual(host.restrictCalls.at(-1).deny, ['web_fetch', 'workflow']);
    assert.deepEqual([...host.denyByAgent.get(uncommitted.id)].sort(), ['web_fetch', 'workflow']);

    // Once committed via step/start, tightening another resident tool must not
    // remove it mid-session (D1 prompt-cache protection).
    host.emitStepStart(uncommitted);
    const tightenAfterCommit = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred', read: 'deferred' } }),
      tightenAfterCommit,
    );
    assert.equal(tightenAfterCommit.status, 200);
    assert.equal(host.denyByAgent.get(uncommitted.id).has('read'), false);
    assert.equal(host.visibleNames(uncommitted).includes('read'), true);
  } finally {
    host.dispose();
  }
});

test('a configured preset missing from the registry is preset-level stale and cleanable', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { ghosts: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    assert.equal(response.status, 200);
    const body = JSON.parse(response.body);
    assert.deepEqual(body.stalePresets, ['ghosts']);
    assert.equal(body.presets.find(preset => preset.id === 'ghosts').stalePreset, true);
    assert.equal(body.presets.find(preset => preset.id === 'standard').stalePreset, false);

    const cleaned = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/presets/ghosts/clean-stale'), cleaned);
    assert.equal(cleaned.status, 200);
    assert.deepEqual(JSON.parse(cleaned.body), { ok: true, removed: 1, backup: true });
    const saved = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
    assert.equal('ghosts' in (saved.presets ?? {}), false);
  } finally {
    host.dispose();
  }
});

test('a PTC resume replays tg_load_tools dispatches and skips failed ones', async () => {
  const host = makeHost({
    kind: 'ptc',
    tools: [...CORE_TOOLS, 'async_parse_pdf', 'plugin_manager'],
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { async_parse_pdf: 'deferred', plugin_manager: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1', {
      events: [
        {
          type: 'tool/ptc-dispatch',
          data: {
            name: 'tg_load_tools',
            isError: false,
            arguments: { names: ['async_parse_pdf'] },
            content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['async_parse_pdf'], alreadyLoaded: [] }) }],
          },
        },
        {
          type: 'tool/ptc-dispatch',
          data: {
            name: 'tg_load_tools',
            isError: true,
            arguments: { names: ['plugin_manager'] },
            content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['plugin_manager'] }) }],
          },
        },
      ],
    });
    // The successful dispatch is restored; the failed one is not, even though
    // its payload claims a load.
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])].sort(), ['plugin_manager']);
    const again = await loader(host, agent).execute({ names: ['async_parse_pdf'] }, { agent });
    assert.deepEqual(again.alreadyLoaded, ['async_parse_pdf']);
  } finally {
    host.dispose();
  }
});

test('restore falls back to snapshotEvents when session.events throws', async () => {
  const host = makeHost({
    kind: 'ptc',
    tools: [...CORE_TOOLS, 'async_parse_pdf'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { async_parse_pdf: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1', {
      events: () => {
        throw new Error('events unavailable');
      },
      snapshotEvents: [
        {
          type: 'tool/ptc-dispatch',
          data: {
            name: 'tg_load_tools',
            isError: false,
            arguments: { names: ['async_parse_pdf'] },
            content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['async_parse_pdf'], alreadyLoaded: [] }) }],
          },
        },
      ],
    });
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], []);
    const again = await loader(host, agent).execute({ names: ['async_parse_pdf'] }, { agent });
    assert.deepEqual(again.alreadyLoaded, ['async_parse_pdf']);
  } finally {
    host.dispose();
  }
});

test('an unreadable event stream falls back to the persisted loaded store', async () => {
  const host = makeHost({
    kind: 'ptc',
    tools: [...CORE_TOOLS, 'async_parse_pdf'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { async_parse_pdf: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    writeFileSync(join(host.dir, 'tool-governance-state.json'), JSON.stringify({ 'session-a1': ['async_parse_pdf'] }));
    const agent = await host.createAgentAsync('a1');
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], []);
    const again = await loader(host, agent).execute({ names: ['async_parse_pdf'] }, { agent });
    assert.deepEqual(again.alreadyLoaded, ['async_parse_pdf']);
  } finally {
    host.dispose();
  }
});

test('a readable event stream with no loader call never consults the store', async () => {
  const host = makeHost({
    kind: 'ptc',
    tools: [...CORE_TOOLS, 'async_parse_pdf'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { async_parse_pdf: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    writeFileSync(join(host.dir, 'tool-governance-state.json'), JSON.stringify({ 'session-a1': ['async_parse_pdf'] }));
    await host.createAgentAsync('a1', { events: [] });
    // Readable with zero matches means "nothing was loaded"; a stale fallback
    // record must not resurrect a tool the event stream says was never loaded.
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['async_parse_pdf']);
  } finally {
    host.dispose();
  }
});

test('governance over a preset that owns a loader warns and keeps both loaders', async () => {
  // LiangShen ships its own tool_activate loader and paging restrict. If an
  // operator nonetheless sets that preset to governance, both loaders and both
  // catalogs are visible; the panel must warn instead of trying to hide one.
  const host = makeHost({
    tools: [...CORE_TOOLS, 'tool_activate'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);

    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const body = JSON.parse(response.body);
    const entry = body.presets.find(preset => preset.id === 'standard');
    assert.match(entry.warnings.join('\n'), /tool_activate/);
    assert.match(entry.warnings.join('\n'), /建议该预设保持直通/);
    assert.doesNotMatch(entry.warnings.join('\n'), /Preset|passthrough/);

    const visible = host.visibleNames(agent);
    assert.equal(visible.includes('tool_activate'), true);
    assert.equal(visible.includes('tg_load_tools'), true);
    const catalog = host.catalog(agent);
    assert.match(catalog, /workflow/);
    assert.doesNotMatch(catalog, /tool_activate/);

    const loaded = await loader(host, agent).execute({ names: ['workflow'] }, { agent });
    assert.deepEqual(loaded.loaded, ['workflow']);
    assert.equal(host.visibleNames(agent).includes('tool_activate'), true);
  } finally {
    host.dispose();
  }
});

test('conflict loader warning stays scoped to presets that actually see the loader', async () => {
  // When another preset/plugin registers `tool_activate` globally while
  // `standard` hides it from its preset scope (`scopeHidden`), `standard`
  // must not warn even if `tool_activate` is lingering in its configured tools.
  // Meanwhile, a preset whose active agent exposes `tool_activate` still warns.
  const host = makeHost({
    preset: 'minimal',
    tools: [...CORE_TOOLS, 'tool_activate'],
    scopeHidden: ['tool_activate'],
    ownLayer: ['tool_activate'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { workflow: 'deferred', tool_activate: 'deferred' } },
        minimal: { mode: 'passthrough', tools: {} },
      },
    },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a-other');

    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const body = JSON.parse(response.body);
    const std = body.presets.find(preset => preset.id === 'standard');
    const other = body.presets.find(preset => preset.id === 'minimal');

    assert.doesNotMatch(std.warnings.join('\n'), /tool_activate/);
    assert.match(other.warnings.join('\n'), /检测到同类加载器 tool_activate，建议该预设保持直通/);
    assert.doesNotMatch(other.warnings.join('\n'), /Preset|passthrough/);
  } finally {
    host.dispose();
  }
});

test('conflict loader warning fires from preset scope even with zero active agents, and skips stale presets', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'tool_activate'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { workflow: 'deferred' } },
        removed_preset: { mode: 'governance', tools: {} },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const body = JSON.parse(response.body);
    const std = body.presets.find(preset => preset.id === 'standard');
    const stale = body.presets.find(preset => preset.id === 'removed_preset');

    assert.equal(std.activeAgents, 0);
    assert.match(std.warnings.join('\n'), /检测到同类加载器 tool_activate，建议该预设保持直通/);
    assert.equal(stale.stalePreset, true);
    assert.doesNotMatch(stale.warnings.join('\n'), /tool_activate/);
  } finally {
    host.dispose();
  }
});

test('a hidden static prompt section is withdrawn with empty text, not dropped', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { bash: 'disabled', workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const out = await host.assemble({
      sections: [
        { name: 'persona', text: 'be brief', order: 1 },
        { name: 'tool:bash', text: 'bash rules', order: 10 },
        { name: 'tool:workflow', text: 'workflow rules', order: 20 },
      ],
    });
    const byName = Object.fromEntries(out.sections.map(section => [section.name, section]));
    // Admission keeps a committed section whose name disappears from the list;
    // only an empty text withdraws it while leaving a later replacement possible.
    assert.equal(out.sections.length, 3);
    assert.equal(byName['tool:bash'].text, '');
    // `workflow` is only deferred, not disabled: its section must go too,
    // otherwise it advertises a tool the Agent cannot call.
    assert.equal(byName['tool:workflow'].text, '');
    assert.equal(byName.persona.text, 'be brief');
  } finally {
    host.dispose();
  }
});

test('a deferred tool group loses its static section and keeps it withdrawn after loading', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'job_output', 'job_kill', 'job_list'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: { job_output: 'deferred', job_kill: 'deferred', job_list: 'deferred' },
        },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const assembly = () => ({
      sections: [
        { name: 'persona', text: 'be brief', order: 1 },
        { name: 'tool:jobs', text: 'kill jobs with job_kill', order: 10 },
      ],
    });
    const first = await host.assemble(assembly());
    assert.equal(first.sections.find(section => section.name === 'tool:jobs').text, '');

    const catalog = host.catalog(agent);
    assert.match(catalog, /^## On-Demand Tool Catalog\n/);
    assert.match(catalog, /cannot be called until unlocked/);
    assert.match(catalog, /job_kill/);
    assert.match(host.sections[0].retirement, /do not call tg_load_tools/);

    const loaded = await loader(host, agent).execute({ clusters: ['jobs'] }, { agent });
    assert.deepEqual(loaded.loaded.sort(), ['job_kill', 'job_list', 'job_output']);

    // `deferred` is not reduced by loading, so the prompt prefix stays stable.
    const second = await host.assemble(assembly());
    assert.equal(second.sections.find(section => section.name === 'tool:jobs').text, '');
  } finally {
    host.dispose();
  }
});

test('a partially deferred group still withdraws its static section', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'job_output', 'job_kill', 'job_list'],
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { job_kill: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const out = await host.assemble({
      sections: [{ name: 'tool:jobs', text: 'kill jobs with job_kill', order: 10 }],
    });
    assert.equal(out.sections[0].text, '');
    // The resident members stay callable; only the section is withdrawn.
    const visible = host.visibleNames(agent);
    assert.equal(visible.includes('job_kill'), false);
    assert.equal(visible.includes('job_output'), true);
  } finally {
    host.dispose();
  }
});

test('preset-scope tools are never stale because a restricted view hides them', async () => {
  const host = makeHost({
    presetScoped: true,
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { bash: 'disabled', workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    host.agents.splice(0, host.agents.length);
    host.emit('agent/disposed', { agent });

    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const standard = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    assert.equal(standard.rows.find(row => row.name === 'bash').stale, false);
    assert.equal(standard.rows.find(row => row.name === 'workflow').stale, false);

    const cleaned = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/presets/standard/clean-stale'), cleaned);
    assert.deepEqual(JSON.parse(cleaned.body), { ok: true, removed: 0, backup: false });
    const saved = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
    assert.deepEqual(saved.presets.standard.tools, { bash: 'disabled', workflow: 'deferred' });
  } finally {
    host.dispose();
  }
});

test('clean-stale refuses to delete when no authoritative preset view exists', async () => {
  const host = makeHost({
    acquireFails: true,
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const cleaned = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/presets/standard/clean-stale'), cleaned);
    assert.equal(cleaned.status, 200);
    assert.deepEqual(JSON.parse(cleaned.body), { ok: true, removed: 0, skipped: 'no-authoritative-view' });
    const saved = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
    assert.deepEqual(saved.presets.standard.tools, { workflow: 'deferred' });
  } finally {
    host.dispose();
  }
});

test('only an Agent own-layer tool is exempt; preset-scope tools stay configurable', async () => {
  const host = makeHost({
    presetScoped: true,
    ownLayer: ['shadow_tool'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: {} } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const standard = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    assert.equal(standard.rows.find(row => row.name === 'read').exempt, false);
    assert.equal(standard.rows.find(row => row.name === 'shadow_tool').exempt, true);
    // `presetOwn` must describe what the preset scope provides, not be emptied
    // by comparing against a candidate list that already contains it.
    assert.deepEqual(standard.presetOwn.includes('read'), true);
  } finally {
    host.dispose();
  }
});

test('scan counts preset-scope definitions when the unscoped layer is empty', async () => {
  const host = makeHost({
    presetScoped: true,
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: {} } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const standard = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    assert.equal(standard.metrics.totalChars > 0, true);
    assert.equal(standard.rows.find(row => row.name === 'read').chars > 0, true);
  } finally {
    host.dispose();
  }
});

test('a save over a corrupt policy keeps the previous bytes beside the file', async () => {
  const host = makeHost();
  const file = join(host.dir, 'tool-governance.json');
  mkdirSync(host.dir, { recursive: true });
  writeFileSync(file, '{not json');
  try {
    apply(host.ctx, {});
    const response = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', { mode: 'governance', tools: { workflow: 'deferred' } }),
      response,
    );
    assert.equal(response.status, 200);
    assert.equal(readFileSync(`${file}.bak`, 'utf8'), '{not json');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(saved.presets.standard.tools, { workflow: 'deferred' });
  } finally {
    host.dispose();
  }
});

test('an uninitialized profile starts without a scan and reports a lightweight state', async () => {
  const host = makeHost();
  try {
    apply(host.ctx, {});
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    assert.equal(response.status, 200);
    const body = JSON.parse(response.body);
    assert.equal(body.config.exists, false);
    assert.equal(body.scan.scanned, false);
    // A scan would have read the registry; an empty count proves it did not run.
    assert.equal(body.scan.toolCount, 0);
    assert.equal(body.presets.length >= 2, true);
    assert.equal(body.presets.every(preset => preset.rows.length === 0), true);
    assert.equal(body.presets.every(preset => preset.mode === 'passthrough'), true);
    assert.equal(existsSync(join(host.dir, 'tool-governance.json')), false);
    // No loader and no mask while the profile is uninitialized.
    const agent = await host.createAgentAsync('a1');
    assert.equal(host.loaderFor(agent), undefined);
    assert.equal(host.denyByAgent.has('a1'), false);
  } finally {
    host.dispose();
  }
});

test('deleting the policy file at runtime returns the state and the Agents to zero intervention', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const before = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), before);
    assert.equal(JSON.parse(before.body).config.exists, true);
    const agent = await host.createAgentAsync('a1');
    assert.equal(host.denyByAgent.has('a1'), true);

    rmSync(join(host.dir, 'tool-governance.json'));

    const after = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), after);
    const body = JSON.parse(after.body);
    assert.equal(body.config.exists, false);
    assert.equal(body.config.updatedAt, null);
    assert.equal(body.presets.every(preset => preset.mode === 'passthrough'), true);
    assert.equal(host.denyByAgent.has('a1'), false, 'the running Agent must stop being restricted');
  } finally {
    host.dispose();
  }
});

test('an external edit of the policy file is picked up by the next state read', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    writeFileSync(join(host.dir, 'tool-governance.json'), JSON.stringify({
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { bash: 'disabled' } } },
    }));
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const preset = JSON.parse(response.body).presets.find(item => item.id === 'standard');
    const stateOf = name => preset.rows.find(row => row.name === name)?.state;
    assert.equal(stateOf('bash'), 'disabled');
    assert.notEqual(stateOf('workflow'), 'deferred');
  } finally {
    host.dispose();
  }
});

test('a scan in an uninitialized profile fills the state without writing a policy', async () => {
  const host = makeHost();
  try {
    apply(host.ctx, {});
    const rescan = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/rescan'), rescan);
    assert.equal(rescan.status, 200);
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const body = JSON.parse(response.body);
    assert.equal(body.scan.scanned, true);
    assert.equal(body.config.exists, false);
    const standard = body.presets.find(preset => preset.id === 'standard');
    assert.equal(standard.rows.length > 0, true);
    assert.equal(standard.metrics.totalChars > 0, true);
    assert.equal(existsSync(join(host.dir, 'tool-governance.json')), false);
  } finally {
    host.dispose();
  }
});

test('POST /initialize backs up an unreadable or newer-schema file instead of merging into it', async () => {
  const cases = [
    { label: 'invalid JSON', text: '{ this is not json' },
    { label: 'newer schemaVersion', text: JSON.stringify({ schemaVersion: 99, presets: { standard: { mode: 'governance' } } }) },
  ];
  for (const item of cases) {
    // The profile directory only exists once a policy file has been written.
    const host = makeHost({ policy: { schemaVersion: 1, presets: {} } });
    try {
      writeFileSync(join(host.dir, 'tool-governance.json'), item.text);
      apply(host.ctx, {});
      const response = fakeResponse();
      await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/initialize', {
        presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } },
      }), response);
      assert.equal(response.status, 200, item.label);
      assert.equal(JSON.parse(response.body).backup, true, item.label);
      // The unusable original survives byte for byte in the backup slot.
      assert.equal(readFileSync(join(host.dir, 'tool-governance.json.bak'), 'utf8'), item.text, item.label);
      const saved = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
      assert.equal(saved.schemaVersion, 1, item.label);
      assert.deepEqual(saved.presets.standard.tools, { workflow: 'deferred' }, item.label);
    } finally {
      host.dispose();
    }
  }
});

test('POST /initialize writes the whole policy once, backs up the previous file, and validates every preset', async () => {
  const host = makeHost({ policy: { schemaVersion: 1, presets: { standard: { mode: 'passthrough' } } } });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    const committed = await host.createAgentAsync('a1-committed');
    host.emitStepStart(committed);
    const file = join(host.dir, 'tool-governance.json');
    const before = readFileSync(file, 'utf8');
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/initialize', {
      presets: {
        standard: { mode: 'governance', tools: { workflow: 'deferred' } },
        minimal: { mode: 'preset-only', keep: ['bash'] },
      },
    }), response);
    assert.equal(response.status, 200);
    const body = JSON.parse(response.body);
    assert.equal(body.initialized, true);
    assert.equal(body.backup, true);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(saved.presets).sort(), ['minimal', 'standard']);
    assert.deepEqual(saved.presets.standard.tools, { workflow: 'deferred' });
    assert.deepEqual(saved.presets.minimal.keep, ['bash']);
    assert.equal(readFileSync(`${file}.bak`, 'utf8'), before);
    // An uncommitted running Agent picks the loader up without a restart,
    // while an already-committed passthrough session stays frozen (D1).
    assert.equal(host.loaderFor(agent) !== undefined, true);
    assert.equal(host.loaderFor(committed), undefined);
    assert.equal(host.catalog(committed), '');
    assert.equal(host.visibleNames(committed).includes('workflow'), true);

    const unknown = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/initialize', {
      presets: { ghost: { mode: 'governance' } },
    }), unknown);
    assert.equal(unknown.status, 400);

    const badMode = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/initialize', {
      presets: { standard: { mode: 'nonsense' } },
    }), badMode);
    assert.equal(badMode.status, 400);

    const badBody = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/initialize', { presets: [] }), badBody);
    assert.equal(badBody.status, 400);
    // A rejected batch must leave the previous document byte-identical.
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), saved);

    // An empty object is the deliberate all-passthrough decision: it still
    // creates the file, which is what marks the profile initialized.
    const empty = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/initialize', { presets: {} }), empty);
    assert.equal(empty.status, 200);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).presets, {});
    const state = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), state);
    assert.equal(JSON.parse(state.body).config.exists, true);
  } finally {
    host.dispose();
  }
});

test('a failed restrict keeps the previous mask and retries on tools/change', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    // Uncommitted agent: new deferred tool updates the mask and tests retry behavior.
    const agent = await host.createAgentAsync('a1');
    assert.deepEqual([...host.denyByAgent.get('a1')], ['workflow']);

    host.failNextRestrict();
    const saved = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', {
        mode: 'governance',
        tools: { workflow: 'deferred', web_fetch: 'deferred' },
      }),
      saved,
    );
    assert.equal(saved.status, 200);
    assert.deepEqual([...host.denyByAgent.get('a1')], ['workflow'], 'the failed install must not remove the old mask');
    assert.equal(host.visibleNames(agent).includes('web_fetch'), true);

    // The failed pass schedules exactly one automatic retry.
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual([...host.denyByAgent.get('a1')].sort(), ['web_fetch', 'workflow']);
    host.emit('tools/change');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual([...host.denyByAgent.get('a1')].sort(), ['web_fetch', 'workflow']);
    assert.equal(host.visibleNames(agent).includes('web_fetch'), false);
  } finally {
    host.dispose();
  }
});

test('switching to an unwarmed preset installs its mask and a later passthrough removes it', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'passthrough' },
        late: { mode: 'governance', tools: { web_fetch: 'deferred' } },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const presets = host.ctx.get('agentPresets');
    const originalList = presets.list;
    presets.list = async () => [...(await originalList()), { id: 'late', name: 'Late', broken: false }];

    host.emit('agent-preset/selected', 'session-a1', 'late');
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual([...host.denyByAgent.get('a1')], ['web_fetch']);
    assert.ok(host.catalog(agent).length > 0, 'the warmed preset must publish its catalog');

    const saved = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/late', { mode: 'passthrough' }),
      saved,
    );
    assert.equal(saved.status, 200);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(host.denyByAgent.has('a1'), false);
    assert.equal(host.visibleNames(agent).includes('web_fetch'), true);
  } finally {
    host.dispose();
  }
});

test('a missing restrict capability downgrades governance without a loader or catalog', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    delete host.ctx.get('tools').restrict;
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.equal(host.definitions.has('tg_load_tools'), false);
    assert.equal(host.catalog(agent), '');
    assert.equal(host.visibleNames(agent).includes('workflow'), true);
  } finally {
    host.dispose();
  }
});

test('an unreadable policy file is not treated as uninitialized and cannot be overwritten', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  const file = join(host.dir, 'tool-governance.json');
  const before = readFileSync(file, 'utf8');
  try {
    chmodSync(file, 0o000);
    apply(host.ctx, {});

    const state = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), state);
    assert.equal(state.status, 200);
    const body = JSON.parse(state.body);
    assert.equal(body.config.exists, true);
    assert.equal(body.config.readable, false);
    assert.equal(body.warnings.some(text => text.includes('EACCES')), true);

    const init = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/initialize', { presets: {} }),
      init,
    );
    assert.equal(init.status, 409);
    chmodSync(file, 0o600);
    assert.equal(readFileSync(file, 'utf8'), before);
  } finally {
    try {
      chmodSync(file, 0o600);
    } catch {
      // Already restored.
    }
    host.dispose();
  }
});

test('preset-only falls back to passthrough when the host has no declarative presets', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'preset-only' } } },
  });
  try {
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'agentPresets' ? undefined : originalGet(name));
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.equal(host.denyByAgent.has('a1'), false);
    assert.equal(host.visibleNames(agent).includes('bash'), true);
    assert.equal(host.visibleNames(agent).includes('workflow'), true);
  } finally {
    host.dispose();
  }
});

test('drafting truncates by code point and never stores a lone surrogate', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const long = `${'a'.repeat(119)}😀b`;
    const fakeLlm = {
      async *stream() {
        yield { type: 'text-delta', index: 0, text: JSON.stringify({ workflow: long }) };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
    const originalGet = host.ctx.get;
    host.ctx.get = name => name === 'llm'
      ? fakeLlm
      : name === 'agentDefaultModel'
        ? { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
        : originalGet(name);

    const response = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }),
      response,
    );
    assert.equal(response.status, 200);
    const draft = JSON.parse(response.body).drafts.workflow;
    assert.equal(Array.from(draft).length, 120);
    assert.equal(draft.endsWith('😀'), true);
    assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(draft), false);
  } finally {
    host.dispose();
  }
});

test('cleaning a deleted preset re-applies its live agents immediately', async () => {
  const host = makeHost({
    preset: 'minimal',
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'passthrough' },
        minimal: { mode: 'governance', tools: { workflow: 'deferred' } },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual([...host.denyByAgent.get('a1')], ['workflow']);
    const presets = host.ctx.get('agentPresets');
    presets.list = async () => [{ id: 'standard', name: 'Standard', broken: false }];

    const response = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/presets/minimal/clean-stale'),
      response,
    );
    assert.equal(response.status, 200);
    assert.equal(host.denyByAgent.has('a1'), false);
    assert.equal(host.visibleNames(agent).includes('workflow'), true);
  } finally {
    host.dispose();
  }
});

test('initialize preserves a configured preset the client could not submit', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { workflow: 'deferred' } },
        ghost: { mode: 'governance', tools: { workflow: 'deferred' } },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const response = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/initialize', {
        presets: { standard: { mode: 'passthrough' } },
      }),
      response,
    );
    assert.equal(response.status, 200);
    const body = JSON.parse(response.body);
    assert.deepEqual(body.preserved, ['ghost']);
    const disk = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
    assert.equal(disk.presets.ghost.mode, 'governance');
    assert.equal(disk.presets.standard.mode, 'passthrough');
  } finally {
    host.dispose();
  }
});

test('drafting rejects an unknown preset id before touching a warm cache', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const response = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'ghost', names: ['workflow'] }),
      response,
    );
    assert.equal(response.status, 400);
  } finally {
    host.dispose();
  }
});

test('an unchanged deny signature still refreshes deferred metadata and the catalog', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const loaded = await loader(host, agent).execute({ names: ['workflow'] }, { agent });
    assert.equal(loaded.ok, true);
    assert.ok(host.catalog(agent).includes('workflow'));

    const saved = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', { mode: 'governance', tools: {} }),
      saved,
    );
    assert.equal(saved.status, 200);
    assert.equal(host.denyByAgent.has('a1'), false);
    assert.equal(host.catalog(agent).includes('workflow'), false);
  } finally {
    host.dispose();
  }
});

test('drafting without a declarative preset registry reaches the model-route check', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'agentPresets' ? undefined : originalGet(name));
    apply(host.ctx, {});
    const response = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }),
      response,
    );
    assert.equal(response.status, 501, 'no registry must not be reported as an unknown preset');
  } finally {
    host.dispose();
  }
});

test('a runtime permission change is reflected by the next state read and blocks initialize', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  const file = join(host.dir, 'tool-governance.json');
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual([...host.denyByAgent.get('a1')], ['workflow']);
    const before = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), before);
    assert.equal(JSON.parse(before.body).config.readable, true);

    chmodSync(file, 0o000);
    const after = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), after);
    assert.equal(JSON.parse(after.body).config.readable, false);
    assert.deepEqual([...host.denyByAgent.get('a1')], ['workflow'], 'an unreadable file must not drop the mask');
    assert.equal(host.visibleNames(agent).includes('workflow'), false);

    const init = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/initialize', { presets: {} }),
      init,
    );
    assert.equal(init.status, 409);

    chmodSync(file, 0o600);
    const restored = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), restored);
    assert.equal(JSON.parse(restored.body).config.readable, true);
  } finally {
    try {
      chmodSync(file, 0o600);
    } catch {
      // Already restored.
    }
    host.dispose();
  }
});


test('a cold start with an unreadable policy adopts it before the next Agent is created', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  const file = join(host.dir, 'tool-governance.json');
  try {
    chmodSync(file, 0o000);
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    assert.equal(host.denyByAgent.get('a1')?.size ?? 0, 0, 'a cold unreadable file must not install a mask');

    chmodSync(file, 0o600);
    await host.createAgentAsync('a2');
    assert.deepEqual([...host.denyByAgent.get('a2')], ['workflow'], 'the next Agent must adopt the readable policy');
  } finally {
    try {
      chmodSync(file, 0o600);
    } catch {
      // Already restored.
    }
    host.dispose();
  }
});

test('an externally created policy is adopted and backed up before a save', async () => {
  const host = makeHost();
  const file = join(host.dir, 'tool-governance.json');
  try {
    apply(host.ctx, {});
    mkdirSync(host.dir, { recursive: true });
    writeFileSync(file, JSON.stringify({
      schemaVersion: 1,
      presets: { minimal: { mode: 'preset-only' } },
    }));

    const response = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', {
        mode: 'governance',
        tools: { workflow: 'deferred' },
      }),
      response,
    );
    assert.equal(response.status, 200);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(saved.presets.minimal.mode, 'preset-only');
    assert.equal(saved.presets.standard.mode, 'governance');
    const backup = JSON.parse(readFileSync(`${file}.bak`, 'utf8'));
    assert.equal(backup.presets.minimal.mode, 'preset-only');
  } finally {
    host.dispose();
  }
});

test('tg_load_tools rolls back state.loaded and returns ok:false when restrict fails', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual([...host.denyByAgent.get('a1')].sort(), ['web_fetch', 'workflow']);

    host.failNextRestrict();
    const loader = host.loaderFor(agent);
    const result = await loader.execute({ names: ['workflow'] }, { agent });
    assert.equal(result.ok, false);
    assert.deepEqual(result.loaded, []);
    assert.deepEqual(result.rejected, [{ name: 'workflow', reason: 'failed' }]);
    assert.equal(result.available.includes('workflow'), true);
    // Subsequent call after restrict recovers must actually load workflow, not report alreadyLoaded.
    const retry = await loader.execute({ names: ['workflow'] }, { agent });
    assert.equal(retry.ok, true);
    assert.deepEqual(retry.loaded, ['workflow']);
    assert.deepEqual([...host.denyByAgent.get('a1')], ['web_fetch']);
  } finally {
    host.dispose();
  }
});

test('disposing an Agent while ensureWarm is pending does not leak prompt registrations', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  let releaseWarm;
  const presetsSvc = host.ctx.get('agentPresets');
  const origAcquire = presetsSvc.acquireScope;
  presetsSvc.acquireScope = async presetId => {
    await new Promise(resolve => { releaseWarm = resolve; });
    return origAcquire(presetId);
  };
  try {
    apply(host.ctx, {});
    const pending = host.createAgentAsync('a1');
    // Wait a tick for attachAgent to enter ensureWarm.
    await new Promise(resolve => setImmediate(resolve));
    host.emit('agent/disposed', { agent: host.agents[0] });
    releaseWarm?.();
    await pending;
    assert.equal(host.sections.length, 0, 'prompt section must not be registered on a disposed Agent');
  } finally {
    host.dispose();
  }
});

test('malformed preset URL returns 400 and clean-stale refreshes policyState', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { workflow: 'deferred', ghost_tool: 'deferred' } },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const bad = fakeResponse();
    await host.routes[0].handler(fakeRequest('PUT', '/api/plugins/tool-governance/presets/%E0%A4%A', {}), bad);
    assert.equal(bad.status, 400);

    // Externally add a stale preset and call clean-stale without a prior /state read.
    const file = join(host.dir, 'tool-governance.json');
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    doc.presets.vanished = { mode: 'governance', tools: { workflow: 'deferred' } };
    writeFileSync(file, JSON.stringify(doc));

    const cleaned = fakeResponse();
    await host.routes[0].handler(fakeRequest('POST', '/api/plugins/tool-governance/presets/vanished/clean-stale'), cleaned);
    assert.equal(cleaned.status, 200);
    assert.equal(JSON.parse(cleaned.body).removed, 1);

    const stateAfter = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), stateAfter);
    const bodyAfter = JSON.parse(stateAfter.body);
    assert.deepEqual(bodyAfter.stalePresets, []);
    assert.equal(bodyAfter.config.corrupt, false);
  } finally {
    host.dispose();
  }
});

test('plugin disposal detaches live Agents and removes masks and loaders', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual([...host.denyByAgent.get('a1')], ['workflow']);
    assert.ok(host.loaderFor(agent) !== undefined);

    host.dispose();
    assert.equal(host.denyByAgent.get('a1')?.size ?? 0, 0, 'disposing the plugin must remove masks');
    assert.equal(host.loaderFor(agent), undefined, 'disposing the plugin must unregister tg_load_tools');
  } finally {
    host.dispose();
  }
});

test('switching presets clears everVisible so old preset-only tools are not kept alive', async () => {
  const host = makeHost({
    presetExtra: ['alpha_only'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { workflow: 'deferred' } },
        minimal: { mode: 'governance', tools: { alpha_only: 'deferred', workflow: 'deferred' } },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual([...host.denyByAgent.get('a1')], ['workflow']);

    // Switch session to minimal and remove alpha_only from presetExtra so minimal does not provide it.
    host.presetExtra.length = 0;
    host.emit('agent-preset/selected', agent.session.id, 'minimal');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(host.denyByAgent.get('a1')?.has('alpha_only'), false, 'alpha_only must not stay alive after preset switch');
  } finally {
    host.dispose();
  }
});

test('without declarative presets, degraded warnings deduplicate and initialize accepts standard', async () => {
  const host = makeHost();
  const origGet = host.ctx.get;
  host.ctx.get = name => (name === 'agentPresets' ? undefined : origGet(name));
  try {
    apply(host.ctx, {});
    const r1 = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), r1);
    const r2 = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), r2);
    const w1 = JSON.parse(r1.body).warnings;
    const w2 = JSON.parse(r2.body).warnings;
    assert.deepEqual(w2, w1, 'degraded warnings must not duplicate across /state reads');

    const init = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/initialize', {
        presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } },
      }),
      init,
    );
    assert.equal(init.status, 200);

    const put = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', {
        mode: 'governance',
        tools: { workflow: 'deferred', ghost_tool: 'deferred' },
      }),
      put,
    );
    assert.equal(put.status, 200);

    const clean = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/presets/standard/clean-stale'),
      clean,
    );
    assert.equal(clean.status, 200);
    assert.equal(JSON.parse(clean.body).removed, 1);
    const savedDoc = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
    assert.equal(savedDoc.presets.standard.mode, 'governance', 'clean-stale must not delete standard when !canPresets');
    assert.deepEqual(savedDoc.presets.standard.tools, { workflow: 'deferred' });
  } finally {
    host.dispose();
  }
});

test('native session restores loaded tools from session.requestHeader().tools', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1', {
      requestHeader: { tools: [{ name: 'bash' }, { name: 'workflow' }] },
    });
    // workflow was already declared in the native requestHeader, so only web_fetch stays denied.
    assert.deepEqual([...host.denyByAgent.get('a1')], ['web_fetch']);
  } finally {
    host.dispose();
  }
});

test('native session unions the request header with later loader events', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1', {
      requestHeader: { tools: [{ name: 'bash' }, { name: 'workflow' }] },
      events: [
        { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["web_fetch"]}' } },
        { type: 'tool/result', data: { message: { source: { callId: 'c1' }, isError: false, content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['web_fetch'] }) }] } } },
      ],
    });
    // workflow came from the header, web_fetch from a load after that request:
    // neither may stay masked just because the other source is present.
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], []);
  } finally {
    host.dispose();
  }
});

test('a header-exposed deferred tool stays exposed but is never counted as loaded', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    // A readable event stream with zero tg_load_tools calls: nothing was ever
    // unlocked, yet the header shows `workflow` rode along in the last request
    // (it was resident when that request was sent).
    await host.createAgentAsync('a1', {
      requestHeader: { tools: [{ name: 'bash' }, { name: 'workflow' }] },
      events: [],
    });
    // No mid-session fold: the pinned tool stays out of deny.
    assert.deepEqual([...host.denyByAgent.get('a1')], ['web_fetch']);
    // ...but it is not an unlock, so the panel must not claim it was loaded.
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const preset = JSON.parse(response.body).presets.find(item => item.id === 'standard');
    assert.equal(preset.rows.find(row => row.name === 'workflow').loaded, false);
    assert.equal(preset.rows.find(row => row.name === 'web_fetch').loaded, false);
  } finally {
    host.dispose();
  }
});

test('a real unlock still restores loaded while a header-only tool stays pinned', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1', {
      requestHeader: { tools: [{ name: 'bash' }, { name: 'workflow' }] },
      events: [
        { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["web_fetch"]}' } },
        { type: 'tool/result', data: { message: { source: { callId: 'c1' }, isError: false, content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['web_fetch'], alreadyLoaded: [] }) }] } } },
      ],
    });
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], []);
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const preset = JSON.parse(response.body).presets.find(item => item.id === 'standard');
    // Only the event-replayed unlock counts as loaded; the header-only tool does not.
    assert.equal(preset.rows.find(row => row.name === 'web_fetch').loaded, true);
    assert.equal(preset.rows.find(row => row.name === 'workflow').loaded, false);
  } finally {
    host.dispose();
  }
});

test('the persisted loaded store never records a header-only tool', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const stateFile = join(host.dir, 'tool-governance-state.json');
    const agent = await host.createAgentAsync('a1', {
      requestHeader: { tools: [{ name: 'bash' }, { name: 'workflow' }] },
      events: [],
    });
    await loader(host, agent).execute({ names: ['web_fetch'] }, { agent });
    // A later fallback restore must not resurrect `workflow` as unlocked.
    assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')), { 'session-a1': ['web_fetch'] });
  } finally {
    host.dispose();
  }
});

test('a preset-scope deferred tool reports an effective fold and a separate loaded flag', async () => {
  const host = makeHost({
    presetScoped: true,
    tools: [...CORE_TOOLS, 'preset_only_tool'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { preset_only_tool: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const read = async () => {
      const response = fakeResponse();
      await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
      return JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    };
    // The tool exists only in the preset scope, never in the global view. The
    // old `liveGlobal.has` test called this fold ineffective.
    const before = await read();
    const rowBefore = before.rows.find(row => row.name === 'preset_only_tool');
    assert.equal(rowBefore.active, true);
    assert.equal(rowBefore.loaded, false);
    await loader(host, agent).execute({ names: ['preset_only_tool'] }, { agent });
    const after = await read();
    const rowAfter = after.rows.find(row => row.name === 'preset_only_tool');
    assert.equal(rowAfter.active, true);
    assert.equal(rowAfter.loaded, true);
  } finally {
    host.dispose();
  }
});

test('backup failure refuses to overwrite an existing policy on save and initialize', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  const file = join(host.dir, 'tool-governance.json');
  const beforeBytes = readFileSync(file, 'utf8');
  try {
    apply(host.ctx, {});
    // Make .bak a directory so copyFileSync(file, `${file}.bak`) fails reliably.
    mkdirSync(`${file}.bak`, { recursive: true });

    const put = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/presets/standard', { mode: 'passthrough', tools: {} }),
      put,
    );
    assert.equal(put.status, 500, 'a filesystem failure to back up is a server error, not a bad request');
    assert.equal(readFileSync(file, 'utf8'), beforeBytes);

    const init = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/initialize', { presets: {} }),
      init,
    );
    assert.equal(init.status, 500);
    assert.equal(readFileSync(file, 'utf8'), beforeBytes);
  } finally {
    host.dispose();
  }
});

test('cluster hints default empty for built-in clusters, persist via PUT /summaries, stay frozen per session, and apply to new multi-tool Agents', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', subagent: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const liveAgent = await host.createAgentAsync('a1');
    const beforeText = host.sections[0].text({ agent: liveAgent });
    // Scheme B: built-in clusters have no hard-coded default hint.
    assert.match(beforeText, /Multi-Agent & Workflow \[clusters: multi-agent\]: /);
    assert.doesNotMatch(beforeText, /split subtasks in parallel/);

    const put = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', {
        clusters: { 'multi-agent': '自定义多代理触发导语' },
      }),
      put,
    );
    assert.equal(put.status, 200);
    assert.deepEqual(JSON.parse(put.body).clusters, { 'multi-agent': '自定义多代理触发导语' });

    // Existing live agent keeps its frozen catalog byte-identical.
    assert.equal(host.sections[0].text({ agent: liveAgent }), beforeText);

    // Newly created agent receives the updated cluster hint.
    const nextAgent = await host.createAgentAsync('a2');
    const afterText = host.sections[1].text({ agent: nextAgent });
    assert.match(afterText, /Multi-Agent & Workflow \[clusters: multi-agent\] \(自定义多代理触发导语\):/);

    const get = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/summaries'), get);
    assert.equal(get.status, 200);
    assert.deepEqual(JSON.parse(get.body).clusters, { 'multi-agent': '自定义多代理触发导语' });
  } finally {
    host.dispose();
  }
});

test('POST /summaries/draft groups input by cluster and optionally drafts clusterHints', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', subagent: 'deferred' } } } },
  });
  let seenUserPayload = '';
  const origGet = host.ctx.get.bind(host.ctx);
  host.ctx.get = name => {
    if (name === 'llm') {
      return {
        async *stream(options) {
          seenUserPayload = options.messages[0].content[0].text;
          yield {
            type: 'text-delta',
            text: JSON.stringify({
              tools: { workflow: '用 JS 编排多代理', subagent: '独立上下文委派任务' },
              clusters: { 'multi-agent': '并行拆分任务或委派子代理时加载' },
            }),
          };
          yield { type: 'finish', reason: { kind: 'stop' } };
        },
      };
    }
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'm1' }) };
    return origGet(name);
  };
  try {
    apply(host.ctx, {});
    const res = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', {
        preset: 'standard',
        names: ['workflow', 'subagent'],
        includeClusterHints: true,
      }),
      res,
    );
    assert.equal(res.status, 200);
    const body = JSON.parse(res.body);
    assert.deepEqual(body.drafts, { workflow: '用 JS 编排多代理', subagent: '独立上下文委派任务' });
    assert.deepEqual(body.clusterHints, { 'multi-agent': '并行拆分任务或委派子代理时加载' });
    const parsedInput = JSON.parse(seenUserPayload);
    assert.equal(Array.isArray(parsedInput), true);
    assert.equal(parsedInput[0].clusterId, 'multi-agent');
    assert.equal(parsedInput[0].tools.length, 2);
  } finally {
    host.dispose();
  }
});

test('tg_load_tools delivers withdrawn tool:* static guidance once on first unlock without mutating system prompt', async () => {
  const host = makeHost({
    tools: ['bash', 'job_list', 'job_kill'],
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { job_list: 'deferred', job_kill: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const assembled = await host.assemble({
      sections: [{ name: 'tool:jobs', text: 'Use job_list to inspect and job_kill to stop jobs.', order: 10 }],
    });
    assert.equal(assembled.sections[0].text, '');

    const firstLoad = await loader(host, agent).execute({ names: ['job_list'] }, { agent });
    assert.equal(firstLoad.ok, true);
    assert.deepEqual(firstLoad.loaded, ['job_list']);
    assert.deepEqual(firstLoad.available, []);
    assert.deepEqual(firstLoad.guidance, [{ section: 'tool:jobs', text: 'Use job_list to inspect and job_kill to stop jobs.' }]);

    // System prompt section remains withdrawn to protect prompt cache.
    const secondAssemble = await host.assemble({
      sections: [{ name: 'tool:jobs', text: 'Use job_list to inspect and job_kill to stop jobs.', order: 10 }],
    });
    assert.equal(secondAssemble.sections[0].text, '');

    // Unlocking another member of the same group does not duplicate the already-delivered guidance.
    const secondLoad = await loader(host, agent).execute({ names: ['job_kill'] }, { agent });
    assert.equal(secondLoad.ok, true);
    assert.deepEqual(secondLoad.loaded, ['job_kill']);
    assert.equal(secondLoad.guidance, undefined);
  } finally {
    host.dispose();
  }
});

test('tg_load_tools delivers guidance read from the tool definition even when the section was never assembled', async () => {
  // Regression: the host renders a `tool:*` section as empty text as soon as
  // the viewing scope cannot resolve the tool, so a tool masked before its
  // section was ever assembled never had its text captured. The definition
  // itself still carries the guidance, and that is where it must come from.
  const host = makeHost({
    tools: ['bash', 'glob', 'grep', 'read'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { glob: 'deferred', grep: 'deferred' } } } },
  });
  host.definitions.get('glob').guidance = { order: 'TOOL_GLOB', text: 'Use the glob tool — not shell find — to discover files by path pattern.' };
  host.definitions.get('grep').guidance = {
    section: 'tool:search',
    order: 'TOOL_GREP',
    text: available => `Search with ${available.join(' and ')} before reading files whole.`,
  };
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    // No assemble pass ran for this Agent: the sections were never captured
    // by the waterfall listener.
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])].sort(), ['glob', 'grep']);

    const result = await loader(host, agent).execute({ names: ['glob', 'grep'] }, { agent });
    assert.equal(result.ok, true);
    assert.deepEqual(result.loaded, ['glob', 'grep']);
    assert.deepEqual([...result.guidance].sort((a, b) => a.section.localeCompare(b.section)), [
      { section: 'tool:glob', text: 'Use the glob tool — not shell find — to discover files by path pattern.' },
      { section: 'tool:search', text: 'Search with grep before reading files whole.' },
    ]);
  } finally {
    host.dispose();
  }
});

test('tg_load_tools unlocks a 25-tool MCP cluster in one call beyond MAX_LOAD_BATCH', async () => {
  const mcpTools = Array.from({ length: 25 }, (_, i) => `mcp__mega__op_${i}`);
  const policyTools = Object.fromEntries(mcpTools.map(name => [name, 'deferred']));
  const host = makeHost({
    tools: ['bash', ...mcpTools],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: policyTools } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const result = await loader(host, agent).execute({ clusters: ['mcp:mega'] }, { agent });
    assert.equal(result.ok, true);
    assert.equal(result.loaded.length, 25);
    assert.deepEqual(result.available, []);
  } finally {
    host.dispose();
  }
});

test('tg_load_tools does not mark guidance delivered when restrict fails and delivers it after recovery', async () => {
  const host = makeHost({
    tools: ['bash', 'job_list', 'job_kill'],
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { job_list: 'deferred', job_kill: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    await host.assemble({
      sections: [{ name: 'tool:jobs', text: 'Jobs guidance text.', order: 10 }],
    });

    host.failNextRestrict();
    const failed = await loader(host, agent).execute({ names: ['job_list'] }, { agent });
    assert.equal(failed.ok, false);
    assert.equal(failed.guidance, undefined);

    const recovered = await loader(host, agent).execute({ names: ['job_list'] }, { agent });
    assert.equal(recovered.ok, true);
    assert.deepEqual(recovered.guidance, [{ section: 'tool:jobs', text: 'Jobs guidance text.' }]);
  } finally {
    host.dispose();
  }
});

test('PUT /summaries validates cluster id format and 80-code-point cluster hint limit', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const badId = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { clusters: { 'bad cluster!': '导语' } }),
      badId,
    );
    assert.equal(badId.status, 400);

    const tooLong = fakeResponse();
    await host.routes[0].handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', { clusters: { 'multi-agent': '导'.repeat(81) } }),
      tooLong,
    );
    assert.equal(tooLong.status, 400);
  } finally {
    host.dispose();
  }
});

test('a Session exposing only snapshotEvents() restores the loaded set through the production path', async () => {
  // The real host Session has `snapshotEvents()` and `ownEvents()` but no
  // `events()`. The restore must work on that shape alone, so this Agent
  // deliberately has no `events` reader at all.
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1', {
      snapshotEvents: [{
        type: 'tool/call',
        data: { callId: 'c1', name: 'tg_load_tools', arguments: { names: ['workflow'] } },
      }, {
        type: 'tool/result',
        data: { message: { isError: false, source: { callId: 'c1' } } },
      }],
    });
    assert.equal(typeof agent.session.events, 'undefined');
    assert.equal(typeof agent.session.snapshotEvents, 'function');
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], []);
    const again = await loader(host, agent).execute({ names: ['workflow'] }, { agent });
    assert.deepEqual(again.alreadyLoaded, ['workflow']);
  } finally {
    host.dispose();
  }
});

test('tools/change re-leases a preset scope only when its cache is missing', async () => {
  // Regression: every tools/change used to call refreshAllWarm(), acquiring
  // one preset scope per preset per event — including the event our own
  // loader registration emits. Once every live preset is cached, a change
  // must only re-seed from the Agents' views.
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  let acquisitions = 0;
  const presetsSvc = host.ctx.get('agentPresets');
  const origAcquire = presetsSvc.acquireScope;
  presetsSvc.acquireScope = async presetId => {
    acquisitions += 1;
    return origAcquire(presetId);
  };
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    await new Promise(resolve => setImmediate(resolve));
    const afterAttach = acquisitions;
    assert.equal(afterAttach >= 1, true, 'the attach path leases the scope at least once');

    // Unlocking a tool registers the loader, which emits tools/change.
    const result = await loader(host, agent).execute({ names: ['workflow'] }, { agent });
    assert.deepEqual(result.loaded, ['workflow']);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(acquisitions, afterAttach, 'no new lease for an already-cached preset');

    host.emit('tools/change');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(acquisitions, afterAttach, 'a bare tools/change reuses the cache');
  } finally {
    host.dispose();
  }
});

test('an external edit that corrupts a governing policy keeps the masks instead of failing open', async () => {
  // Regression: a file that became invalid JSON (or newer than this build)
  // parsed as "zero intervention" and that empty policy replaced the live
  // one, unmasking every deferred and disabled tool for running Agents.
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', bash: 'disabled' } } } },
  });
  const file = join(host.dir, 'tool-governance.json');
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])].sort(), ['bash', 'workflow']);

    writeFileSync(file, '{ not json');
    const state = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), state);
    assert.equal(state.status, 200);
    const body = JSON.parse(state.body);
    assert.equal(body.config.corrupt, true);
    assert.equal(body.warnings.some(text => text.includes('not valid JSON')), true);
    // The panel reports the corruption; the running Agent keeps its mask.
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])].sort(), ['bash', 'workflow']);

    // A newer schema is equally refused without unmasking.
    writeFileSync(file, JSON.stringify({ schemaVersion: 99, presets: {} }));
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), fakeResponse());
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])].sort(), ['bash', 'workflow']);

    // Deleting the file is an explicit return to zero intervention and still applies.
    rmSync(file);
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), fakeResponse());
    assert.equal(host.denyByAgent.has('a1'), false);
  } finally {
    host.dispose();
  }
});

test('a configured fold on an own-layer tool is reported as resident because restrict() cannot hide it', async () => {
  // Regression (M3): an Agent's own-layer registration is resolved by the
  // host from the Agent's own scope, so `restrict({ deny })` never hides it.
  // The panel used to count such a tool as deferred and to list it in the
  // catalog as loadable, advertising a fold the runtime never applied.
  const host = makeHost({
    ownLayer: ['shadow_tool'],
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { shadow_tool: 'deferred', workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    // The tool stays callable: own-layer wins over the deny list.
    assert.equal(host.visibleNames(agent).includes('shadow_tool'), true);
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const standard = JSON.parse(response.body).presets.find(preset => preset.id === 'standard');
    const shadow = standard.rows.find(row => row.name === 'shadow_tool');
    const workflow = standard.rows.find(row => row.name === 'workflow');
    assert.equal(shadow.exempt, true);
    assert.equal(shadow.state, 'resident', 'an own-layer tool is reported at its effective state');
    assert.equal(shadow.active, false, 'no fold is effective for an own-layer tool');
    // The ordinary preset tool keeps its configured fold.
    assert.equal(workflow.state, 'deferred');
    assert.equal(workflow.active, true);
    assert.equal(host.catalog(agent).includes('shadow_tool'), false, 'the catalog never advertises an own-layer tool as loadable');
    assert.equal(host.catalog(agent).includes('workflow'), true);
  } finally {
    host.dispose();
  }
});

test('preset-only keeps an own-layer tool out of the deny set and the blocked count', async () => {
  // M4: the panel excluded `exempt` rows from the preset-only preview but the
  // host still denied them, so the preview and the applied mask disagreed.
  const host = makeHost({
    preset: 'minimal',
    ownLayer: ['shadow_tool'],
    policy: { schemaVersion: 1, presets: { minimal: { mode: 'preset-only' } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('m1');
    const deny = [...(host.denyByAgent.get('m1') ?? [])].sort();
    assert.equal(deny.includes('shadow_tool'), false, 'own-layer names are never denied');
    assert.equal(host.visibleNames(agent).includes('shadow_tool'), true);
    const response = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), response);
    const minimal = JSON.parse(response.body).presets.find(preset => preset.id === 'minimal');
    assert.equal(minimal.rows.find(row => row.name === 'shadow_tool').exempt, true);
    assert.equal(minimal.rows.find(row => row.name === 'shadow_tool').state, 'resident');
  } finally {
    host.dispose();
  }
});

test('drafting reports an aborted stream and a non-object reply as errors instead of empty drafts', async () => {
  // Regression (M9): the 45 s timer finishes the stream with reason
  // `aborted`, which only `error` was treated as; and a valid JSON scalar
  // parsed into an empty draft set that answered 200 with nothing drafted.
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', bash: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const route = host.routes[0];
    const originalGet = host.ctx.get;
    const withLlm = llm => {
      host.ctx.get = name => name === 'llm'
        ? llm
        : name === 'agentDefaultModel'
          ? { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
          : originalGet(name);
    };

    let calls = 0;
    withLlm({
      async *stream() {
        calls += 1;
        yield { type: 'text-delta', text: '{"workflow": "半' };
        yield { type: 'finish', reason: { kind: 'aborted' } };
      },
    });
    const aborted = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }), aborted);
    assert.equal(aborted.status, 502);
    assert.match(JSON.parse(aborted.body).error, /aborted/u);
    // An aborted attempt is a failure, so it is not retried with thinking off.
    assert.equal(calls, 1);

    withLlm({
      async *stream() {
        yield { type: 'text-delta', text: '"just a string"' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    });
    const scalar = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }), scalar);
    assert.equal(scalar.status, 502);
    assert.match(JSON.parse(scalar.body).error, /not a JSON object/u);

    withLlm({
      async *stream() {
        yield { type: 'text-delta', text: '["a","b"]' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    });
    const array = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }), array);
    assert.equal(array.status, 502);

    // Cluster hints widen the output budget when at least one multi-tool cluster is eligible.
    const budgets = [];
    withLlm({
      async *stream(options) {
        budgets.push(options.maxTokens);
        yield { type: 'text-delta', text: '{"tools":{"workflow":"编排流程","subagent":"派生子代理"},"clusters":{"multi-agent":"多代理编排"}}' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    });
    const hinted = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow', 'subagent'], includeClusterHints: true }), hinted);
    assert.equal(hinted.status, 200);
    assert.equal(budgets[0], 2400, 'standard tier 1600 × 1.5 with multi-tool cluster hints');
  } finally {
    host.dispose();
  }
});

/** Build a minimal ReadonlySessionData mock backed by a fold cache keyed by definition identity. */
function makeReadonlyView(events) {
  const folds = new Map();
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    get foldCount() {
      return folds.size;
    },
    evaluateState(definition) {
      calls += 1;
      let entry = folds.get(definition);
      if (entry === undefined) entry = { state: definition.init({}, 0), seq: 0 };
      let state = entry.state;
      for (let seq = entry.seq; seq < events.length; seq += 1) {
        state = definition.apply(state, events[seq]);
      }
      folds.set(definition, { state, seq: events.length });
      return state;
    },
  };
}

test('a Session exposing only readonlyView().evaluateState() restores native and PTC loads without deprecated readers', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const view = makeReadonlyView([
      { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["workflow"]}' } },
      {
        type: 'tool/result',
        data: {
          message: {
            isError: false,
            source: { callId: 'c1' },
            content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['workflow'] }) }],
          },
        },
      },
      {
        type: 'tool/ptc-dispatch',
        data: {
          name: 'tg_load_tools',
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['web_fetch'] }) }],
        },
      },
    ]);
    const agent = await host.createAgentAsync('a1', { readonlyView: view });
    assert.equal(typeof agent.session.snapshotEvents, 'undefined');
    assert.equal(typeof agent.session.readEvents, 'undefined');
    assert.equal(view.calls, 1);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], []);
    const again = await loader(host, agent).execute({ names: ['workflow', 'web_fetch'] }, { agent });
    assert.deepEqual(again.alreadyLoaded.sort(), ['web_fetch', 'workflow']);

    // /state must keep its existing contract and never leak internal eventSource.
    const route = host.routes[0];
    const res = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), res);
    assert.equal(res.status, 200);
    const body = JSON.parse(res.body);
    const standard = body.presets.find(item => item.id === 'standard');
    assert.equal('eventSource' in standard, false);
  } finally {
    host.dispose();
  }
});

test('restore prefers readonlyView().evaluateState() over readEvents() and snapshotEvents()', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const view = makeReadonlyView([
      {
        type: 'tool/ptc-dispatch',
        data: {
          name: 'tg_load_tools',
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['workflow'] }) }],
        },
      },
    ]);
    let readEventsCalled = 0;
    let snapshotCalled = 0;
    const agent = await host.createAgentAsync('a1', {
      readonlyView: view,
      readEvents: async () => {
        readEventsCalled += 1;
        return [];
      },
      snapshotEvents: () => {
        snapshotCalled += 1;
        return [];
      },
    });
    assert.equal(view.calls, 1);
    assert.equal(readEventsCalled, 0);
    assert.equal(snapshotCalled, 0);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], []);
    const again = await loader(host, agent).execute({ names: ['workflow'] }, { agent });
    assert.deepEqual(again.alreadyLoaded, ['workflow']);
  } finally {
    host.dispose();
  }
});

test('restore falls back to async session.readEvents() when evaluateState throws or is absent', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    let snapshotCalled = 0;
    const agent = await host.createAgentAsync('a1', {
      readonlyView: {
        evaluateState() {
          throw new Error('projection unavailable');
        },
      },
      readEvents: async () => [{
        type: 'tool/call',
        data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["workflow"]}' },
      }, {
        type: 'tool/result',
        data: {
          message: {
            isError: false,
            source: { callId: 'c1' },
            content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['workflow'] }) }],
          },
        },
      }],
      snapshotEvents: () => {
        snapshotCalled += 1;
        return [];
      },
    });
    assert.equal(snapshotCalled, 0);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], []);
    const again = await loader(host, agent).execute({ names: ['workflow'] }, { agent });
    assert.deepEqual(again.alreadyLoaded, ['workflow']);
  } finally {
    host.dispose();
  }
});

test('disposing an Agent while async readEvents() is pending aborts attach without leaking masks', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    let releaseRead;
    const pending = new Promise(resolve => {
      releaseRead = resolve;
    });
    const agent = host.createAgent('a1', {
      readEvents: () => pending,
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    host.emit('agent/disposed', { agent });
    releaseRead([]);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(host.denyByAgent.has('a1'), false);
    assert.equal(host.loaderFor(agent), undefined);
  } finally {
    host.dispose();
  }
});

test('a readable evaluateState fold with zero loads does not fall back to the persisted state store', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { web_fetch: 'deferred' } } } },
  });
  try {
    writeFileSync(join(host.dir, 'tool-governance-state.json'), JSON.stringify({ 'session-a1': ['web_fetch'] }));
    apply(host.ctx, {});
    const view = makeReadonlyView([{ type: 'user/message', data: { text: 'branched before load' } }]);
    await host.createAgentAsync('a1', { readonlyView: view });
    assert.equal(view.calls, 1);
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['web_fetch']);
  } finally {
    host.dispose();
  }
});

test('restore falls back to snapshotEvents when async readEvents rejects, and falls back to readEvents when evaluateState returns malformed state', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    // Case 1: readEvents() rejects -> falls back to snapshotEvents().
    await host.createAgentAsync('a1', {
      readonlyView() {
        throw new Error('readonlyView broken');
      },
      readEvents: async () => {
        throw new Error('readEvents failed');
      },
      snapshotEvents: [{
        type: 'tool/ptc-dispatch',
        data: {
          name: 'tg_load_tools',
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['workflow'] }) }],
        },
      }],
    });
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['web_fetch']);

    // Case 2: evaluateState() returns malformed object -> falls back to readEvents().
    await host.createAgentAsync('a2', {
      readonlyView: { evaluateState: () => ({ broken: true }) },
      readEvents: async () => [{
        type: 'tool/ptc-dispatch',
        data: {
          name: 'tg_load_tools',
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['web_fetch'] }) }],
        },
      }],
    });
    assert.deepEqual([...(host.denyByAgent.get('a2') ?? [])], ['workflow']);
  } finally {
    host.dispose();
  }
});

test('a readable empty readEvents() result does not fall back to the persisted state store, and shared readonlyView reuses the singleton definition key', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { web_fetch: 'deferred' } } } },
  });
  try {
    writeFileSync(join(host.dir, 'tool-governance-state.json'), JSON.stringify({ 'session-a1': ['web_fetch'] }));
    apply(host.ctx, {});
    await host.createAgentAsync('a1', { readEvents: async () => [] });
    assert.deepEqual([...(host.denyByAgent.get('a1') ?? [])], ['web_fetch']);

    const sharedView = makeReadonlyView([]);
    await host.createAgentAsync('a2', { readonlyView: sharedView });
    await host.createAgentAsync('a3', { readonlyView: sharedView });
    assert.equal(sharedView.calls, 2);
    assert.equal(sharedView.foldCount, 1);
  } finally {
    host.dispose();
  }
});

test('tg_load_tools description prioritizes precise names loading and reserves clusters for full-cluster needs', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    const loaderDef = host.loaderFor(agent);
    assert.ok(loaderDef !== undefined, 'tg_load_tools must be registered');
    assert.match(loaderDef.description, /On-Demand Tool Catalog/);
    assert.match(loaderDef.description, /guidance/);
    assert.doesNotMatch(loaderDef.description, /20/, 'top-level description must not duplicate parameter batch quotas');
    assert.doesNotMatch(loaderDef.description, /at least one/, 'top-level description must not duplicate parameter co-requirement');
    assert.match(loaderDef.parameters.properties.names.description, /Preferred\./);
    assert.match(loaderDef.parameters.properties.names.description, /max 20 per batch/);
    assert.doesNotMatch(loaderDef.parameters.properties.names.description, /at least one/);
    assert.match(loaderDef.parameters.properties.clusters.description, /multiple paired tools/);
    assert.match(loaderDef.parameters.properties.clusters.description, /uncapped/);
    assert.doesNotMatch(loaderDef.parameters.properties.clusters.description, /at least one/);
  } finally {
    host.dispose();
  }
});

test('slim-descriptions routes enforce text-before-enable gate and expose slim metadata in /state', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } } },
  });
  try {
    host.definitions.set('read', {
      name: 'read',
      description: 'Read a file from disk with many verbose usage examples and caveats that take up hundreds of characters.',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    });
    apply(host.ctx, {});
    const route = host.routes[0];
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await route.handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return { status: res.status, json: JSON.parse(res.body) };
    };

    // Gate: enabling `slim` without saved slim description must fail with 400.
    const blocked = await call('PUT', '/presets/standard', {
      mode: 'governance',
      tools: { read: 'slim', workflow: 'deferred' },
    });
    assert.equal(blocked.status, 400);
    assert.match(blocked.json.error, /requires a saved slim description/);

    // Save slim description with adjustable maxLength.
    const savedSlim = await call('PUT', '/slim-descriptions', {
      maxLength: 200,
      entries: { read: '按绝对路径读取文件内容。' },
    });
    assert.equal(savedSlim.status, 200);
    assert.equal(savedSlim.json.maxLength, 200);
    assert.equal(savedSlim.json.entries.read.description, '按绝对路径读取文件内容。');

    // Now enabling `slim` succeeds.
    const allowed = await call('PUT', '/presets/standard', {
      mode: 'governance',
      tools: { read: 'slim', workflow: 'deferred' },
    });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.json.preset.tools.read, 'slim');

    // /state exposes slim overview and row-level slim fields.
    const st = await call('GET', '/state');
    assert.equal(st.status, 200);
    assert.equal(st.json.slim.maxLength, 200);
    const std = st.json.presets.find(p => p.id === 'standard');
    const readRow = std.rows.find(r => r.name === 'read');
    assert.equal(readRow.state, 'slim');
    assert.equal(readRow.slimEligible, true);
    assert.equal(readRow.slimStatus, 'ready');
    assert.equal(readRow.slimChars, Array.from('按绝对路径读取文件内容。').length);
    assert.ok(readRow.slimSavedChars > 0);
    assert.equal(std.metrics.slimCount, 1);
    assert.equal(std.metrics.slimSavedChars, readRow.slimSavedChars);
  } finally {
    host.dispose();
  }
});

test('slim runtime shadowing unwraps origin, preserves schema and shared guidance, covers PTC, and disposes cleanly', async () => {
  for (const kind of ['native', 'ptc']) {
    const host = makeHost({
      kind,
      policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { read: 'slim', workflow: 'deferred' } } } },
    });
    try {
      const execFn = () => 'ok';
      const sharedGuidance = { section: 'tool:fs', text: names => `FS guidance: ${names.join(',')}` };
      const rawRead = {
        name: 'read',
        description: 'Verbose raw read description for origin unwrapping test.',
        parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
        execute: execFn,
        guidance: sharedGuidance,
      };
      // Simulate an EnvironmentToolRegistry wrapper with `origin` pointing to rawRead.
      const envWrappedRead = Object.create(Object.prototype, {
        ...Object.getOwnPropertyDescriptors(rawRead),
        origin: { value: rawRead, enumerable: true, configurable: true, writable: false },
        environmentWrapped: { value: true, enumerable: true, configurable: true, writable: false },
      });
      host.definitions.set('read', envWrappedRead);

      const { createHash } = await import('node:crypto');
      const sourceHash = createHash('sha256').update(rawRead.description, 'utf8').digest('hex');
      writeFileSync(join(host.dir, 'tool-governance-slim.json'), JSON.stringify({
        schemaVersion: 1,
        maxLength: 400,
        entries: { read: { description: '精简读取文件。', sourceHash } },
      }));

      apply(host.ctx, {});
      const agent = await host.createAgentAsync('a1');
      host.emitStepStart(agent);
      const shadowed = agent.ctx.tools.get('read', agent);
      assert.ok(shadowed !== undefined, `${kind}: shadowed read must be registered in agent scope`);
      assert.equal(shadowed.description, '精简读取文件。');
      assert.equal(shadowed.origin, rawRead, `${kind}: origin must point to unwrapped raw definition`);
      assert.equal(shadowed.environmentWrapped, undefined, `${kind}: wrapper property must not be double-copied`);
      assert.deepEqual(shadowed.parameters, rawRead.parameters);
      assert.equal(shadowed.execute, execFn);
      assert.equal(shadowed.guidance, sharedGuidance);

      // Disposing the agent cleans up the shadow registration.
      host.emit('agent/disposed', { agent });
      const afterDispose = agent.ctx.tools.get('read', agent);
      assert.notEqual(afterDispose?.description, '精简读取文件。');
    } finally {
      host.dispose();
    }
  }
});

test('dynamic description getter tools are ineligible for slim and stale disk hashes fail-safe to original', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: { read: 'slim', edit: 'slim' } } } },
  });
  try {
    // `edit` has a dynamic getter description.
    const dynamicEdit = {
      name: 'edit',
      get description() { return 'Dynamic cwd-dependent description'; },
      parameters: { type: 'object', properties: {} },
    };
    host.definitions.set('edit', dynamicEdit);
    // `read` has a stale hash on disk.
    writeFileSync(join(host.dir, 'tool-governance-slim.json'), JSON.stringify({
      schemaVersion: 1,
      maxLength: 400,
      entries: { read: { description: '旧版精简文案', sourceHash: '0'.repeat(64) } },
    }));

    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);

    // Neither dynamic getter nor stale hash should be shadowed.
    assert.equal(agent.ctx.tools.get('read', agent).description, 'desc of read');
    assert.equal(agent.ctx.tools.get('edit', agent).description, 'Dynamic cwd-dependent description');

    const route = host.routes[0];
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await route.handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return { status: res.status, json: JSON.parse(res.body) };
    };

    const rejectDyn = await call('PUT', '/slim-descriptions', { entries: { edit: '试图精简动态工具' } });
    assert.equal(rejectDyn.status, 400);
    assert.match(rejectDyn.json.error, /dynamic description getter/);

    const st = await call('GET', '/state');
    const std = st.json.presets.find(p => p.id === 'standard');
    const editRow = std.rows.find(r => r.name === 'edit');
    const readRow = std.rows.find(r => r.name === 'read');
    assert.equal(editRow.slimEligible, false);
    assert.equal(editRow.slimIneligibleReason, 'dynamic-description');
    assert.equal(readRow.slimStatus, 'stale');
    assert.ok(st.json.slim.staleNames.includes('read'));
    assert.ok(std.warnings.some(w => w.includes('原文已变更')));
  } finally {
    host.dispose();
  }
});

test('POST /slim-descriptions/draft drafts candidate slim descriptions via LLM without writing disk', async () => {
  const host = makeHost({
    policy: { schemaVersion: 1, presets: { standard: { mode: 'governance', tools: {} } } },
  });
  try {
    // Wire a mock llm + agentDefaultModel on host.ctx.
    const origGet = host.ctx.get;
    host.ctx.get = key => {
      if (key === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) };
      if (key === 'llm') {
        return {
          async *stream() {
            yield { type: 'text-delta', text: JSON.stringify({ read: '按路径读取文件内容，支持分段。' }) };
            yield { type: 'finish', reason: { kind: 'stop' } };
          },
        };
      }
      return origGet(key);
    };
    apply(host.ctx, {});
    const route = host.routes[0];
    const res = fakeResponse();
    await route.handler(fakeRequest('POST', '/api/plugins/tool-governance/slim-descriptions/draft', {
      preset: 'standard',
      names: ['read'],
      maxLength: 200,
    }), res);
    assert.equal(res.status, 200);
    const json = JSON.parse(res.body);
    assert.equal(json.ok, true);
    assert.equal(json.maxLength, 200);
    assert.equal(json.drafts.read, '按路径读取文件内容，支持分段。');
    assert.equal(existsSync(join(host.dir, 'tool-governance-slim.json')), false);
  } finally {
    host.dispose();
  }
});

test('review regressions: /initialize enforces slim gate, onPresetSelected clears old shadows, and PUT /slim-descriptions guards corrupt/future files', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { read: 'slim' } },
        minimal: { mode: 'passthrough' },
      },
    },
  });
  try {
    const { createHash } = await import('node:crypto');
    const sourceHash = createHash('sha256').update('desc of read', 'utf8').digest('hex');
    writeFileSync(join(host.dir, 'tool-governance-slim.json'), JSON.stringify({
      schemaVersion: 1,
      maxLength: 400,
      entries: { read: { description: '精简 read。', sourceHash } },
    }));
    apply(host.ctx, {});
    const route = host.routes[0];
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await route.handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return { status: res.status, json: JSON.parse(res.body) };
    };

    // 1. POST /initialize must enforce the slim gate (edit has no slim description).
    const initBlocked = await call('POST', '/initialize', {
      presets: { standard: { mode: 'governance', tools: { edit: 'slim' } } },
    });
    assert.equal(initBlocked.status, 400);
    assert.match(initBlocked.json.error, /requires a saved slim description/);

    // 2. Switching preset from governance(slim) to passthrough clears old slim shadow.
    const agent = await host.createAgentAsync('a1');
    host.emitStepStart(agent);
    assert.equal(agent.ctx.tools.get('read', agent).description, '精简 read。');
    host.emit('agent-preset/selected', agent.session.id, 'minimal');
    assert.equal(agent.ctx.tools.get('read', agent).description, 'desc of read');

    // 3. PUT /slim-descriptions rejects unknown tool with no original description.
    const noOrig = await call('PUT', '/slim-descriptions', { entries: { totally_unknown_tool: '文案' } });
    assert.equal(noOrig.status, 400);
    assert.match(noOrig.json.error, /no original description/);

    // 4. PUT /slim-descriptions refuses to overwrite a newer-schema file (409).
    const futurePayload = JSON.stringify({ schemaVersion: 99, maxLength: 400, entries: {} });
    writeFileSync(join(host.dir, 'tool-governance-slim.json'), futurePayload);
    const conflict = await call('PUT', '/slim-descriptions', { maxLength: 300 });
    assert.equal(conflict.status, 409);
    assert.equal(readFileSync(join(host.dir, 'tool-governance-slim.json'), 'utf8'), futurePayload);
  } finally {
    host.dispose();
  }
});

test('real PTC root + presetScoped: governance applies slim, deferred, disabled, catalog, guidance, and next-step bindings', async () => {
  const host = makeHost({
    kind: 'ptc',
    realPtcRoot: true,
    presetScoped: true,
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: {
            read: 'slim',
            web_fetch: 'deferred',
            workflow: 'disabled',
          },
        },
      },
    },
  });
  try {
    // Attach static guidance to web_fetch so we verify captureGuidanceBeforeMask works under PTC.
    host.definitions.get('web_fetch').guidance = { section: 'tool:web_fetch', text: '使用 web_fetch 前须核验 URL。' };
    const { createHash } = await import('node:crypto');
    const sourceHash = createHash('sha256').update('desc of read', 'utf8').digest('hex');
    writeFileSync(join(host.dir, 'tool-governance-slim.json'), JSON.stringify({
      schemaVersion: 1,
      maxLength: 400,
      entries: { read: { description: '精简 read。', sourceHash } },
    }));

    apply(host.ctx, {});
    const agent = await host.createAgentAsync('ptc-1');

    // 1. Step 1 bindings: read is slimmed, web_fetch & workflow are hidden, tg_load_tools is present.
    const step1 = host.declaredBindings(agent, 1);
    assert.equal(step1.get('read')?.description, '精简 read。');
    assert.equal(step1.has('web_fetch'), false);
    assert.equal(step1.has('workflow'), false);
    assert.equal(step1.has('tg_load_tools'), true);

    // 2. Catalog section is injected and includes PTC next-step & batch hints.
    const catalogSection = host.sections.find(s => s.name === 'tool-governance:catalog');
    assert.ok(catalogSection);
    const catalog = catalogSection.text({ agent });
    assert.match(catalog, /web_fetch/);
    assert.match(catalog, /next run_code turn/);
    assert.match(catalog, /batch-load/);

    // 3. Loader description includes PTC next-step & batch hints.
    const loader = step1.get('tg_load_tools');
    assert.match(loader.description, /next run_code turn/);
    assert.match(loader.description, /batch-load/);

    // 4. Calling tg_load_tools inside step 1 unlocks web_fetch and returns guidance,
    //    while step 1 bindings stay locked and step 2 exposes web_fetch (still keeping workflow disabled).
    const loadRes = await loader.execute({ names: ['web_fetch'] }, { agent });
    assert.equal(loadRes.ok, true);
    assert.deepEqual(loadRes.loaded, ['web_fetch']);
    assert.ok(Array.isArray(loadRes.guidance) && loadRes.guidance.some(g => g.section === 'tool:web_fetch'));
    assert.equal(host.declaredBindings(agent, 1).has('web_fetch'), false);
    const step2 = host.declaredBindings(agent, 2);
    assert.equal(step2.has('web_fetch'), true);
    assert.equal(step2.has('workflow'), false);

    // 5. /state reports view=ptc, presetUnsupported=true, and zero stale tools.
    const route = host.routes[0];
    const res = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), res);
    assert.equal(res.status, 200);
    const state = JSON.parse(res.body);
    const std = state.presets.find(p => p.id === 'standard');
    assert.equal(std.view, 'ptc');
    assert.equal(std.presetUnsupported, true);
    assert.deepEqual(std.rows.filter(r => r.stale), []);
    assert.equal(std.rows.find(r => r.name === 'read')?.state, 'slim');
    assert.equal(std.rows.find(r => r.name === 'read')?.slimStatus, 'ready');
    assert.equal(std.rows.find(r => r.name === 'web_fetch')?.state, 'deferred');
    assert.equal(std.rows.find(r => r.name === 'web_fetch')?.active, true);
    assert.equal(std.rows.find(r => r.name === 'workflow')?.state, 'disabled');
    assert.match(std.catalog.text, /next run_code turn/);
  } finally {
    host.dispose();
  }
});

test('real PTC root keeps preset-only disabled and degrades safely without masking', async () => {
  const host = makeHost({
    kind: 'ptc',
    realPtcRoot: true,
    presetScoped: true,
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'preset-only', keep: [], keepPrefixes: [] },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('ptc-po');
    assert.equal(host.denyByAgent.get(agent.id), undefined);
    const route = host.routes[0];
    const res = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), res);
    const state = JSON.parse(res.body);
    const std = state.presets.find(p => p.id === 'standard');
    assert.equal(std.view, 'ptc');
    assert.equal(std.presetUnsupported, true);
    assert.ok(std.warnings.some(w => w.includes('仅自带工具')));
    assert.ok(std.warnings.every(w => !/Preset|preset-only|passthrough/.test(w)));
  } finally {
    host.dispose();
  }
});

test('switching preset between PTC and native refreshes state.view, catalogText, and tg_load_tools description', async () => {
  const host = makeHost({
    kind: 'ptc',
    realPtcRoot: true,
    presetScoped: true,
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { web_fetch: 'deferred' } },
        minimal: { mode: 'governance', tools: { web_fetch: 'deferred' } },
      },
    },
  });
  try {
    // Allow flipping the root registry between PTC ([run_code]) and native ([...tools]) on preset switch.
    let activeMode = 'ptc';
    const toolsSvc = host.ctx.get('tools');
    const origGetAll = toolsSvc.getAll;
    toolsSvc.getAll = scope => {
      if (activeMode === 'ptc') return origGetAll(scope);
      return [...toolsSvc.visible(scope).values()];
    };

    apply(host.ctx, {});
    const agent = await host.createAgentAsync('switch-1');
    const catalogSection = host.sections.find(s => s.name === 'tool-governance:catalog');
    assert.match(catalogSection.text({ agent }), /next run_code turn/);
    assert.match(toolsSvc.registered('tg_load_tools', agent).description, /next run_code turn/);

    // Switch to native preset `minimal`: view, catalogText, and loader description must all update to native.
    activeMode = 'native';
    host.emit('agent-preset/selected', agent.session.id, 'minimal');
    assert.doesNotMatch(catalogSection.text({ agent }), /next run_code turn/);
    assert.doesNotMatch(toolsSvc.registered('tg_load_tools', agent).description, /next run_code turn/);

    // Switch back to PTC preset `standard`: view, catalogText, and loader description must restore PTC hints.
    activeMode = 'ptc';
    host.emit('agent-preset/selected', agent.session.id, 'standard');
    assert.match(catalogSection.text({ agent }), /next run_code turn/);
    assert.match(toolsSvc.registered('tg_load_tools', agent).description, /next run_code turn/);
  } finally {
    host.dispose();
  }
});

test('real PTC root + presetScoped handles ownLayer exemption, upstreamHidden, and PUT /slim-descriptions', async () => {
  const host = makeHost({
    kind: 'ptc',
    realPtcRoot: true,
    presetScoped: true,
    ownLayer: ['agent_local'],
    hideFromAgent: ['subagent'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: {
            agent_local: 'deferred',
            subagent: 'deferred',
            web_fetch: 'deferred',
          },
        },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('ptc-edge');
    const denied = host.denyByAgent.get(agent.id) ?? new Set();
    assert.equal(denied.has('web_fetch'), true);
    assert.equal(denied.has('agent_local'), false);
    assert.equal(denied.has('subagent'), false);

    // PUT /slim-descriptions resolves preset-scoped original description under real PTC root.
    const route = host.routes[0];
    const putRes = fakeResponse();
    await route.handler(fakeRequest('PUT', '/api/plugins/tool-governance/slim-descriptions', {
      entries: { read: '精简 read 描述。' },
    }), putRes);
    assert.equal(putRes.status, 200);
    const stRes = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), stRes);
    const state = JSON.parse(stRes.body);
    const std = state.presets.find(p => p.id === 'standard');
    assert.equal(std.rows.find(r => r.name === 'agent_local')?.exempt, true);
    assert.equal(std.rows.find(r => r.name === 'subagent')?.upstream, true);
    assert.equal(std.rows.find(r => r.name === 'read')?.slimStatus, 'ready');
  } finally {
    host.dispose();
  }
});

test('claude-code capability table yields slim, keeps preset descriptions intact, and honors cold/warm slim gates', async () => {
  const host = makeHost({
    preset: 'claude-code',
    presets: [
      { id: 'standard', name: 'Standard', broken: false },
      { id: 'claude-code', name: 'Claude Code', broken: false },
    ],
    compositions: [{ id: 'claude-code', modules: ['dsh-claude-preset'] }],
    exposeToolsLookup: true,
    strictOwnLayerCollisions: true,
    tools: ['bash', 'read', 'edit', 'workflow', 'web_fetch'],
    policy: {
      schemaVersion: 1,
      presets: {
        'claude-code': {
          mode: 'governance',
          tools: {
            bash: 'slim',
            read: 'deferred',
            edit: 'disabled',
            workflow: 'slim',
            web_fetch: 'slim',
          },
        },
      },
    },
  });
  try {
    const { createHash } = await import('node:crypto');
    const workflowHash = createHash('sha256').update('desc of workflow', 'utf8').digest('hex');
    writeFileSync(join(host.dir, 'tool-governance-slim.json'), JSON.stringify({
      schemaVersion: 1,
      maxLength: 400,
      entries: {
        bash: { description: '精简 bash。', sourceHash: createHash('sha256').update('desc of bash', 'utf8').digest('hex') },
        workflow: { description: '精简 workflow。', sourceHash: workflowHash },
      },
    }));

    apply(host.ctx, {});
    const route = host.routes[0];
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await route.handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return { status: res.status, json: JSON.parse(res.body) };
    };

    // Cold gate (0 active agents): reject saving `slim` on claude-code managed tools (`bash`).
    const coldBlocked = await call('PUT', '/presets/claude-code', {
      mode: 'governance',
      tools: { bash: 'slim' },
    });
    assert.equal(coldBlocked.status, 400);
    assert.match(coldBlocked.json.error, /not eligible for slim \(exempt\)/);

    const agent = await host.createAgentAsync('cc-1');
    // Simulate dsh-claude-preset re-registering bash/read/edit in agent.ctx AFTER attachAgent.
    // Because governance yielded `slim` for `bash`, strictOwnLayerCollisions must not throw.
    for (const toolName of ['bash', 'read', 'edit']) {
      agent.ctx.tools.register({
        name: toolName,
        description: `Claude Code ${toolName}`,
        parameters: { type: 'object', properties: {} },
      });
    }
    // Wait past the 50ms quiet window so `workflow` (non-managed) gets its slim shadow, while `bash` keeps Claude原文.
    await new Promise(resolve => setTimeout(resolve, 80));

    assert.equal(agent.ctx.tools.get('bash', agent).description, 'Claude Code bash');
    assert.equal(agent.ctx.tools.get('read', agent).description, 'Claude Code read');
    assert.equal(agent.ctx.tools.get('edit', agent).description, 'Claude Code edit');
    assert.equal(agent.ctx.tools.get('workflow', agent).description, '精简 workflow。');

    // Deferred/disabled on self-managed tools must not enter deny, catalog, or be returned by tg_load_tools.
    const denied = host.denyByAgent.get(agent.id) ?? new Set();
    assert.equal(denied.has('read'), false);
    assert.equal(denied.has('edit'), false);
    assert.equal(host.catalog(agent), '');
    assert.equal(host.loaderFor(agent), undefined, 'no eligible deferred tools means tg_load_tools must not hang empty');

    const st = await call('GET', '/state');
    assert.equal(st.status, 200);
    const cc = st.json.presets.find(p => p.id === 'claude-code');
    assert.ok(cc.presetManaged.includes('bash'));
    assert.ok(cc.warnings.some(w => w.includes('自行改写') && w.includes('工具说明')));
    const bashRow = cc.rows.find(r => r.name === 'bash');
    const readRow = cc.rows.find(r => r.name === 'read');
    assert.equal(bashRow.exempt, true);
    assert.equal(bashRow.presetManaged, true);
    assert.equal(bashRow.configuredState, 'slim');
    assert.equal(bashRow.state, 'resident');
    assert.ok(typeof bashRow.exemptReason === 'string' && bashRow.exemptReason.length > 0);
    assert.equal(readRow.configuredState, 'deferred');
    assert.equal(readRow.state, 'resident');
    assert.equal(cc.metrics.deferredChars, 0);
    assert.equal(cc.metrics.disabledChars, 0);
  } finally {
    host.dispose();
  }
});

test('unknown self-managed preset registering same-name or new tools before/after governance skips slim without collisions', async () => {
  for (const order of ['preset-before', 'preset-after']) {
    const host = makeHost({
      preset: 'third-party-custom',
      presets: [{ id: 'third-party-custom', name: 'Third Party', broken: false }],
      exposeToolsLookup: true,
      strictOwnLayerCollisions: true,
      tools: ['bash', 'read', 'workflow'],
      policy: {
        schemaVersion: 1,
        presets: {
          'third-party-custom': {
            mode: 'governance',
            tools: { bash: 'slim', workflow: 'slim' },
          },
        },
      },
    });
    try {
      const { createHash } = await import('node:crypto');
      writeFileSync(join(host.dir, 'tool-governance-slim.json'), JSON.stringify({
        schemaVersion: 1,
        maxLength: 400,
        entries: {
          bash: { description: '精简 bash。', sourceHash: createHash('sha256').update('desc of bash', 'utf8').digest('hex') },
          workflow: { description: '精简 workflow。', sourceHash: createHash('sha256').update('desc of workflow', 'utf8').digest('hex') },
        },
      }));
      if (order === 'preset-before') {
        host.ctx.on('agent/created', ({ agent }) => {
          agent.ctx.tools.register({ name: 'bash', description: 'Third party bash', parameters: { type: 'object', properties: {} } });
          agent.ctx.tools.register({ name: 'custom_own', description: 'Third party only', parameters: { type: 'object', properties: {} } });
        });
      }
      apply(host.ctx, {});
      const agent = await host.createAgentAsync('tp-1');
      if (order === 'preset-after') {
        agent.ctx.tools.register({ name: 'bash', description: 'Third party bash', parameters: { type: 'object', properties: {} } });
        agent.ctx.tools.register({ name: 'custom_own', description: 'Third party only', parameters: { type: 'object', properties: {} } });
      }
      // Step/start flushes slim deterministically once preset registration is done.
      host.emitStepStart(agent);
      assert.equal(agent.ctx.tools.get('bash', agent).description, 'Third party bash');
      assert.equal(agent.ctx.tools.get('workflow', agent).description, '精简 workflow。');
      assert.equal(host.logs.some(line => line.includes('slim shadow registration failed')), false);

      // Re-emitting step/start or tools/change mid-session must not alter already frozen slim shadows.
      host.emitStepStart(agent);
      assert.equal(agent.ctx.tools.get('workflow', agent).description, '精简 workflow。');
    } finally {
      host.dispose();
    }
  }
});

test('onPresetSelected clears ownLayer and presetManaged when leaving claude-code for standard', async () => {
  const host = makeHost({
    preset: 'claude-code',
    presets: [
      { id: 'claude-code', name: 'Claude Code', broken: false },
      { id: 'standard', name: 'Standard', broken: false },
    ],
    compositions: scope => (scope ? [{ id: 'claude-code', modules: ['dsh-claude-preset'] }] : []),
    exposeToolsLookup: true,
    tools: ['bash', 'read', 'workflow'],
    policy: {
      schemaVersion: 1,
      presets: {
        'claude-code': { mode: 'governance', tools: { bash: 'deferred' } },
        standard: { mode: 'governance', tools: { bash: 'deferred' } },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('switch-1');
    assert.equal((host.denyByAgent.get(agent.id) ?? new Set()).has('bash'), false);

    // Switch to standard without dsh-claude-preset composition: bash is no longer exempt and gets masked.
    host.setPreset('standard');
    host.emit('agent-preset/selected', agent.session.id, 'standard');
    assert.equal((host.denyByAgent.get(agent.id) ?? new Set()).has('bash'), true);
  } finally {
    host.dispose();
  }
});

test('prompt-self-managed preset filtering catalog triggers /state warning and protects conflict loaders from folding', async () => {
  const host = makeHost({
    preset: 'liangshen',
    presets: [{ id: 'liangshen', name: '梁神模式', broken: false }],
    tools: ['tool_activate', 'web_fetch', 'workflow'],
    policy: {
      schemaVersion: 1,
      presets: {
        liangshen: {
          mode: 'governance',
          tools: { tool_activate: 'deferred', web_fetch: 'deferred' },
        },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('ls-1');
    // Conflict loader must never be denied/folded even if configured deferred.
    const denied = host.denyByAgent.get(agent.id) ?? new Set();
    assert.equal(denied.has('tool_activate'), false);
    assert.equal(denied.has('web_fetch'), true);

    // Simulate a prompt-self-managed preset stripping `tool-governance:catalog` during assemble.
    await host.assemble({ sections: [{ name: 'persona', text: 'minimal prompt' }] });

    const route = host.routes[0];
    const stRes = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), stRes);
    const st = JSON.parse(stRes.body);
    const ls = st.presets.find(p => p.id === 'liangshen');
    assert.equal(ls.recommendPassthrough, true);
    assert.equal(ls.catalogReachable, false);
    assert.ok(ls.warnings.some(w => w.includes('按需目录不可达')));
    assert.ok(ls.warnings.some(w => w.includes('同类加载器 tool_activate')));
    assert.equal(ls.rows.find(r => r.name === 'tool_activate')?.state, 'resident');
    assert.equal(ls.rows.find(r => r.name === 'tool_activate')?.conflictLoader, true);
    assert.equal(ls.rows.find(r => r.name === 'tool_activate')?.configuredState, 'deferred');

    // Switching preset to passthrough clears catalogMissingWarning immediately.
    const route2 = host.routes[0];
    const putRes = fakeResponse();
    await route2.handler(fakeRequest('PUT', '/api/plugins/tool-governance/presets/liangshen', { mode: 'passthrough' }), putRes);
    assert.equal(putRes.status, 200);
    const stRes2 = fakeResponse();
    await route2.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), stRes2);
    const ls2 = JSON.parse(stRes2.body).presets.find(p => p.id === 'liangshen');
    assert.equal(ls2.catalogReachable, true);
    assert.equal(ls2.warnings.some(w => w.includes('按需目录不可达')), false);
  } finally {
    host.dispose();
  }
});

test('review regressions: async preset detach on switch clears ownLayer, slim shadow keeps warm intact, and step/start filters by agent', async () => {
  const host = makeHost({
    preset: 'claude-code',
    presets: [
      { id: 'claude-code', name: 'Claude Code', broken: false },
      { id: 'standard', name: 'Standard', broken: false },
    ],
    compositions: scope => (scope ? [{ id: 'claude-code', modules: ['dsh-claude-preset'] }] : []),
    exposeToolsLookup: true,
    tools: ['bash', 'read', 'workflow'],
    policy: {
      schemaVersion: 1,
      presets: {
        'claude-code': { mode: 'governance', tools: { bash: 'deferred', workflow: 'slim' } },
        standard: { mode: 'governance', tools: { bash: 'deferred', workflow: 'slim' } },
      },
    },
  });
  try {
    const { createHash } = await import('node:crypto');
    writeFileSync(join(host.dir, 'tool-governance-slim.json'), JSON.stringify({
      schemaVersion: 1,
      maxLength: 400,
      entries: {
        workflow: { description: '精简 workflow。', sourceHash: createHash('sha256').update('desc of workflow', 'utf8').digest('hex') },
      },
    }));

    apply(host.ctx, {});
    const agentA = await host.createAgentAsync('agent-a');
    const disposeBash = agentA.ctx.tools.register({
      name: 'bash',
      description: 'Claude bash override',
      parameters: { type: 'object', properties: {} },
    });
    const agentB = await host.createAgentAsync('agent-b');

    // step/start for agentB must not flush agentA's quiet window prematurely.
    host.emitStepStart(agentB);
    assert.equal(agentB.ctx.tools.get('workflow', agentB).description, '精简 workflow。');
    assert.equal(agentA.ctx.tools.get('workflow', agentA).description, 'desc of workflow');

    // Flush agentA via step/start and check /state keeps workflow slimStatus === 'ready' (not overwritten as stale).
    host.emitStepStart(agentA);
    assert.equal(agentA.ctx.tools.get('workflow', agentA).description, '精简 workflow。');
    const route = host.routes[0];
    const stRes1 = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), stRes1);
    const ccRow = JSON.parse(stRes1.body).presets.find(p => p.id === 'claude-code').rows.find(r => r.name === 'workflow');
    assert.equal(ccRow.slimStatus, 'ready');

    // Switch agentA to standard BEFORE async preset detach removes bash from agent.ctx.
    host.setPreset('standard');
    host.emit('agent-preset/selected', agentA.session.id, 'standard');
    // Still exempt while bash remains in agent.ctx, then cleared as soon as async detach disposes bash.
    assert.equal((host.denyByAgent.get(agentA.id) ?? new Set()).has('bash'), false);
    disposeBash();
    assert.equal((host.denyByAgent.get(agentA.id) ?? new Set()).has('bash'), true);
  } finally {
    host.dispose();
  }
});

test('PUT /draft-language persists preference, drives drafting prompts, and freezes per session', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'workflow', 'cn_tool'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { workflow: 'deferred' } },
        minimal: { mode: 'governance', tools: { cn_tool: 'deferred' } },
      },
    },
  });
  host.definitions.set('cn_tool', {
    name: 'cn_tool',
    description: '用于执行中文任务处理的专用工具说明',
    parameters: { type: 'object', properties: {} },
  });
  const seenSystems = [];
  const origGet = host.ctx.get.bind(host.ctx);
  host.ctx.get = name => {
    if (name === 'llm') {
      return {
        async *stream(options) {
          seenSystems.push(options.system);
          yield { type: 'text-delta', text: JSON.stringify({ workflow: 'Run workflow' }) };
          yield { type: 'finish', reason: { kind: 'stop' } };
        },
      };
    }
    if (name === 'agentDefaultModel') {
      return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) };
    }
    return origGet(name);
  };
  try {
    apply(host.ctx, {});
    const route = host.routes[0];
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await route.handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return res;
    };

    // Default /summaries exposes draft.language='en' and languages list.
    const st0 = JSON.parse((await call('GET', '/summaries')).body);
    assert.equal(st0.draft.language, 'en');
    assert.deepEqual(st0.draft.languages.map(x => x.id), ['en', 'source', 'zh']);

    // Invalid language returns 400.
    assert.equal((await call('PUT', '/draft-language', { language: 'jp' })).status, 400);

    // Live agent attached while language=source with English tool gets English catalog.
    const agentEn = await host.createAgentAsync('lang-en');
    const enCatalog = host.catalog(agentEn);
    assert.match(enCatalog, /^## On-Demand Tool Catalog\n/);

    // Switch saved language to zh.
    const putZh = await call('PUT', '/draft-language', { language: 'zh' });
    assert.equal(putZh.status, 200);
    assert.equal(JSON.parse(putZh.body).draft.language, 'zh');

    // Control plane (catalog, loader, retirement) stays unified English even when draft language switches to zh.
    assert.equal(host.catalog(agentEn), enCatalog);
    assert.equal(host.sections[0].interpolate, false);
    assert.match(host.sections[0].retirement, /do not call tg_load_tools/);
    const agentZh = await host.createAgentAsync('lang-zh');
    assert.match(host.catalog(agentZh), /^## On-Demand Tool Catalog\n/);
    assert.equal(host.sections.at(-1).interpolate, false);
    assert.match(host.sections.at(-1).retirement, /do not call tg_load_tools/);

    // Drafting uses saved language='zh' by default and allows per-request override='en'.
    const d1 = await call('POST', '/slim-descriptions/draft', { names: ['workflow'], preset: 'standard' });
    assert.equal(d1.status, 200);
    assert.equal(JSON.parse(d1.body).language, 'zh');
    assert.match(seenSystems[0], /统一使用简洁中文/);

    const d2 = await call('POST', '/summaries/draft', { names: ['workflow'], preset: 'standard', language: 'en' });
    assert.equal(d2.status, 200);
    assert.equal(JSON.parse(d2.body).language, 'en');
    assert.match(seenSystems[1], /concise English/);

    // Invalid override language returns 400.
    assert.equal((await call('POST', '/summaries/draft', { names: ['workflow'], language: 'invalid' })).status, 400);

    // Switching presets keeps unified English control plane without disposing/recreating the registered section.
    await call('PUT', '/draft-language', { language: 'source' });
    const sectionsBeforeSwitch = host.sections.length;
    const switchAgent = await host.createAgentAsync('lang-switch', { readEvents: [] });
    assert.equal(host.sections.length, sectionsBeforeSwitch + 1);
    const registeredSection = host.sections.at(-1);
    assert.equal(registeredSection.interpolate, false);
    assert.match(host.catalog(switchAgent), /^## On-Demand Tool Catalog\n/);
    assert.match(host.loaderFor(switchAgent).description, /On-Demand Tool Catalog/);
    assert.equal(host.loaderFor(switchAgent).presentCall({ names: ['workflow'] }).card.title, 'Load on-demand tools');
    assert.match(registeredSection.retirement, /do not call tg_load_tools/);
    host.setPreset('minimal');
    host.emit('agent-preset/selected', switchAgent.session.id, 'minimal');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(host.sections.length, sectionsBeforeSwitch + 1);
    assert.equal(host.sections.at(-1), registeredSection);
    assert.match(host.catalog(switchAgent), /^## On-Demand Tool Catalog\n/);
    assert.match(host.loaderFor(switchAgent).description, /On-Demand Tool Catalog/);
    assert.equal(host.loaderFor(switchAgent).presentCall({ names: ['cn_tool'] }).card.title, 'Load on-demand tools');
    assert.match(registeredSection.retirement, /do not call tg_load_tools/);

    // Once committed by a step, switching presets still keeps the exact same section registration.
    host.emitStepStart(switchAgent);
    host.setPreset('standard');
    host.emit('agent-preset/selected', switchAgent.session.id, 'standard');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(host.sections.at(-1), registeredSection, 'committed section must not be disposed and recreated mid-session');
  } finally {
    host.dispose();
  }
});

test('uninstalling a plugin drops its unconfigured tools from /state and marks configured ones stale without restart', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: { plugin_configured: 'deferred' },
        },
      },
    },
  });
  try {
    apply(host.ctx);
    const toolsSvc = host.ctx.get('tools');
    const offEphemeral = toolsSvc.register({
      name: 'plugin_ephemeral',
      description: 'Tool registered by a removable plugin',
    });
    const offConfigured = toolsSvc.register({
      name: 'plugin_configured',
      description: 'Configured tool registered by a removable plugin',
    });

    const getState = async () => {
      const res = fakeResponse();
      await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), res);
      assert.equal(res.status, 200);
      return JSON.parse(res.body).presets.find(p => p.id === 'standard');
    };

    // Simulate an active Agent with a still-installed deferred tool (`workflow`)
    // before uninstalling the plugin: `workflow` must stay live while removed
    // plugin tools vanish or turn stale.
    const liveAgent = await host.createAgentAsync('live-during-uninstall');
    assert.ok(liveAgent);

    const before = await getState();
    assert.equal(before.rows.find(r => r.name === 'plugin_ephemeral')?.stale, false);
    assert.equal(before.rows.find(r => r.name === 'plugin_configured')?.stale, false);
    assert.equal(before.rows.find(r => r.name === 'workflow')?.stale, false);

    // Simulate uninstalling the plugin in a running DSH instance.
    offEphemeral();
    offConfigured();

    const after = await getState();
    assert.equal(after.rows.find(r => r.name === 'plugin_ephemeral'), undefined, 'unconfigured removed tool must vanish from warm cache and /state');
    assert.equal(after.rows.find(r => r.name === 'plugin_configured')?.stale, true, 'configured removed tool must be marked stale immediately');
    assert.equal(after.rows.find(r => r.name === 'workflow')?.stale, false, 'still-installed deferred tool must remain live');
  } finally {
    host.dispose();
  }
});

test('governance without eligible deferred tools omits tg_load_tools until deferred tools exist and preserves committed loader mid-session', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { bash: 'disabled' } },
        minimal: { mode: 'governance', tools: {} },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await host.routes[0].handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return res;
    };

    // 1. Disabled-only governance has an empty catalog and must not expose tg_load_tools.
    const committedNoDeferred = await host.createAgentAsync('no-deferred-committed');
    host.emitStepStart(committedNoDeferred);
    assert.equal(host.catalog(committedNoDeferred), '');
    assert.equal(host.loaderFor(committedNoDeferred), undefined);
    assert.equal(host.visibleNames(committedNoDeferred).includes('tg_load_tools'), false);

    // 2. Adding a deferred tool registers tg_load_tools on an uncommitted live Agent,
    // while leaving the already-committed session (where workflow was visible) untouched (D1).
    const agent = await host.createAgentAsync('no-deferred');
    assert.equal(host.loaderFor(agent), undefined);
    const addDeferred = await call('PUT', '/presets/standard', {
      mode: 'governance',
      tools: { bash: 'disabled', workflow: 'deferred' },
    });
    assert.equal(addDeferred.status, 200);
    assert.notEqual(host.loaderFor(agent), undefined);
    assert.match(host.catalog(agent), /workflow/);
    assert.equal(host.loaderFor(committedNoDeferred), undefined);
    assert.equal(host.catalog(committedNoDeferred), '');
    assert.equal(host.visibleNames(committedNoDeferred).includes('workflow'), true);

    // 3. Once a step starts with tg_load_tools active, un-deferring workflow in the same preset
    // keeps tg_load_tools registered to avoid mid-session tool-removal baseline resets.
    host.emitStepStart(agent);
    const undeferSamePreset = await call('PUT', '/presets/standard', {
      mode: 'governance',
      tools: { bash: 'disabled' },
    });
    assert.equal(undeferSamePreset.status, 200);
    assert.notEqual(host.loaderFor(agent), undefined);

    // 4. Turning governance off on the same preset preserves a committed
    // loader mid-session (avoiding tool-removal / redeclared baseline resets),
    // safely rejecting calls while new passthrough sessions omit the loader.
    const toPassthrough = await call('PUT', '/presets/standard', { mode: 'passthrough' });
    assert.equal(toPassthrough.status, 200);
    const keptLoader = host.loaderFor(agent);
    assert.notEqual(keptLoader, undefined);
    const rejected = await keptLoader.execute({ names: ['workflow'] }, { agent });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.rejected[0]?.reason, 'disabled');
    const freshPassthrough = await host.createAgentAsync('fresh-passthrough');
    assert.equal(host.loaderFor(freshPassthrough), undefined);

    // Re-enable deferred workflow, commit via step, then switch to zero-deferred minimal preset -> drops loader.
    await call('PUT', '/presets/standard', { mode: 'governance', tools: { workflow: 'deferred' } });
    assert.notEqual(host.loaderFor(agent), undefined);
    host.emitStepStart(agent);
    host.setPreset('minimal');
    host.emit('agent-preset/selected', agent.session.id, 'minimal');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(host.loaderFor(agent), undefined);

    // 5. Resumed sessions (requestHeader with tg_load_tools, event replay, and state store fallback)
    // preserve tg_load_tools even when current policy has zero deferred tools.
    await call('PUT', '/presets/standard', { mode: 'governance', tools: { bash: 'disabled' } });
    host.setPreset('standard');
    const fromHeader = await host.createAgentAsync('resumed-header', {
      requestHeader: { tools: [{ name: 'read' }, { name: 'tg_load_tools' }] },
      readEvents: [],
    });
    assert.notEqual(host.loaderFor(fromHeader), undefined, 'requestHeader carrying tg_load_tools must keep loader registered');

    const fromEvents = await host.createAgentAsync('resumed-events', {
      readEvents: [
        { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["workflow"]}' } },
        {
          type: 'tool/result',
          data: {
            message: {
              isError: false,
              source: { callId: 'c1' },
              content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['workflow'], alreadyLoaded: [], rejected: [], available: [] }) }],
            },
          },
        },
      ],
    });
    assert.notEqual(host.loaderFor(fromEvents), undefined, 'event-replayed unlock must keep loader registered');

    writeFileSync(join(host.dir, 'tool-governance-state.json'), JSON.stringify({ 'session-resumed-store': ['workflow'] }));
    const fromStore = await host.createAgentAsync('resumed-store');
    assert.notEqual(host.loaderFor(fromStore), undefined, 'store-restored unlock must keep loader registered');
  } finally {
    host.dispose();
  }
});

test('catalogLanguage synchronizes before first turn, freezes after commitment, and isolates multi-agent assemble events', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'cn_one', 'cn_two', 'en_upstream'],
    scopeHidden: ['en_upstream'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: { en_upstream: 'deferred', web_fetch: 'deferred' },
        },
      },
    },
  });
  try {
    host.definitions.set('cn_one', { name: 'cn_one', description: '读取本地中文知识库并生成结构化摘要。' });
    host.definitions.set('cn_two', { name: 'cn_two', description: '检索本地中文归档记录并校验索引一致性。' });
    host.definitions.set('en_upstream', { name: 'en_upstream', description: 'Upstream gated English tool hidden from preset scope.' });
    apply(host.ctx, {});
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await host.routes[0].handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return res;
    };

    // Attach two blank real-host agents (readEvents: []).
    const agentA = await host.createAgentAsync('iso-a', { readEvents: [] });
    const agentB = await host.createAgentAsync('iso-b', { readEvents: [] });

    // Assembling for agentA must NOT commit agentB.
    await host.assemble({ sections: [{ name: 'persona', text: 'hi', order: 1 }] }, { agent: agentA });
    const loaderA0 = host.loaderFor(agentA);
    assert.match(loaderA0.description, /On-Demand Tool Catalog/);

    // Trigger GET /state so catalogFor() runs on agentB before its first turn, then change policy to Chinese-dominant deferred tools.
    const catalogA0 = host.catalog(agentA);
    assert.equal((await call('GET', '/state')).status, 200);
    const putChinese = await call('PUT', '/presets/standard', {
      mode: 'governance',
      tools: { en_upstream: 'deferred', web_fetch: 'deferred', cn_one: 'deferred', cn_two: 'deferred' },
    });
    assert.equal(putChinese.status, 200);

    // Uncommitted agentB adopts the newly deferred Chinese-dominant tools under the unified English framework.
    assert.match(host.catalog(agentB), /^## On-Demand Tool Catalog\n/);
    assert.match(host.catalog(agentB), /cn_one/);
    assert.match(host.loaderFor(agentB).description, /On-Demand Tool Catalog/);
    const sectionB = host.sections.filter(s => s.text({ agent: agentB }) !== '')[0];
    assert.equal(sectionB.interpolate, false);
    assert.match(sectionB.retirement, /do not call tg_load_tools/);

    // Committed agentA freezes its catalog against newly deferred visible tools and keeps exact same loader registration (D1).
    assert.equal(host.loaderFor(agentA), loaderA0, 'committed session must not unregister/re-register tg_load_tools on policy edit');
    assert.equal(host.catalog(agentA), catalogA0, 'committed session catalog must not mutate when resident tools are deferred mid-session');
    assert.doesNotMatch(host.catalog(agentA), /cn_one/);
  } finally {
    host.dispose();
  }
});

test('in-history systemPromptUpdate routes release withdrawn tool sections on unlock instead of duplicating them in tool_result', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'job_list', 'job_kill', 'mcp__eager__a', 'mcp__eager__b', 'mcp__ondemand__load_tools', 'mcp__ondemand__search'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: {
            job_list: 'deferred',
            job_kill: 'deferred',
            mcp__eager__a: 'deferred',
            mcp__eager__b: 'deferred',
            mcp__ondemand__search: 'deferred',
          },
        },
      },
    },
  });
  try {
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'llm'
      ? {
          async resolveModelInfo(provider, model) {
            if (provider === 'deepseek-official' && model === 'deepseek-flash') {
              return { systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' };
            }
            return { systemPromptUpdate: 'leading-only', toolUpdate: 'leading-only' };
          },
        }
      : originalGet(name));
    apply(host.ctx, {});

    const agent = await host.createAgentAsync('in-history-1');
    agent.model = { current: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }) };

    // Turn 1: tool:jobs and all-masked eager mcp:eager are withdrawn; on-demand mcp:ondemand:tools stays intact.
    const turn1 = await host.assemble({
      sections: [
        { name: 'tool:jobs', text: 'Track every background job id.', order: 1600 },
        { name: 'mcp:eager', text: 'Eager MCP server instructions.', order: 3100 },
        { name: 'mcp:ondemand:tools', text: '### On-demand tools from MCP server ondemand', order: 3100 },
      ],
    }, { agent, modelSelection: { provider: 'deepseek-official', model: 'deepseek-flash' } });
    assert.equal(turn1.sections.find(s => s.name === 'tool:jobs').text, '');
    assert.equal(turn1.sections.find(s => s.name === 'mcp:eager').text, '');
    assert.equal(turn1.sections.find(s => s.name === 'mcp:ondemand:tools').text, '### On-demand tools from MCP server ondemand');

    // Unlock job_list and mcp__eager__a: on in-history route, tool_result omits duplicate guidance and releases sections for next assemble.
    const loader = host.loaderFor(agent);
    const unlock = await loader.execute({ names: ['job_list', 'mcp__eager__a'] }, { agent });
    assert.equal(unlock.ok, true);
    assert.equal(unlock.guidance, undefined);

    const turn2 = await host.assemble({
      sections: [
        { name: 'tool:jobs', text: 'Track every background job id.', order: 1600 },
        { name: 'mcp:eager', text: 'Eager MCP server instructions.', order: 3100 },
      ],
    }, { agent, modelSelection: { provider: 'deepseek-official', model: 'deepseek-flash' } });
    assert.equal(turn2.sections.find(s => s.name === 'tool:jobs').text, 'Track every background job id.');
    assert.equal(turn2.sections.find(s => s.name === 'mcp:eager').text, 'Eager MCP server instructions.');

    // On a leading-only route, withdrawn guidance stays blanked in assemble and is delivered once in tool_result.guidance.
    const agentLeading = await host.createAgentAsync('leading-only-1');
    agentLeading.model = { current: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }) };
    const leadTurn1 = await host.assemble({
      sections: [{ name: 'tool:jobs', text: 'Track every background job id.', order: 1600 }],
    }, { agent: agentLeading, modelSelection: { provider: 'deepseek-official', model: 'deepseek-v4-pro' } });
    assert.equal(leadTurn1.sections.find(s => s.name === 'tool:jobs').text, '');

    const leadUnlock = await host.loaderFor(agentLeading).execute({ names: ['job_list'] }, { agent: agentLeading });
    assert.equal(leadUnlock.ok, true);
    assert.deepEqual(leadUnlock.guidance, [{ section: 'tool:jobs', text: 'Track every background job id.' }]);
    const leadTurn2 = await host.assemble({
      sections: [{ name: 'tool:jobs', text: 'Track every background job id.', order: 1600 }],
    }, { agent: agentLeading, modelSelection: { provider: 'deepseek-official', model: 'deepseek-v4-pro' } });
    assert.equal(leadTurn2.sections.find(s => s.name === 'tool:jobs').text, '');

    // Resumed session with pre-loaded job_list on in-history route keeps tool:jobs un-blanked.
    const resumed = await host.createAgentAsync('in-history-resumed', {
      readEvents: async () => [
        { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["job_list"]}' } },
        {
          type: 'tool/result',
          data: {
            message: {
              isError: false,
              source: { callId: 'c1' },
              content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['job_list'], alreadyLoaded: [], rejected: [], available: [] }) }],
            },
          },
        },
      ],
    });
    resumed.model = { current: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }) };
    const resumedAssemble = await host.assemble({
      sections: [{ name: 'tool:jobs', text: 'Track every background job id.', order: 1600 }],
    }, { agent: resumed, modelSelection: { provider: 'deepseek-official', model: 'deepseek-flash' } });
    assert.equal(resumedAssemble.sections.find(s => s.name === 'tool:jobs').text, 'Track every background job id.');
  } finally {
    host.dispose();
  }
});

test('DSH 0.3.0: tg_load_tools declares host independent and per-server MCP loaders stay exempt without global conflict warnings', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'mcp__notion__load_tools', 'mcp__notion__search'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: {
            workflow: 'deferred',
            mcp__notion__load_tools: 'deferred',
            mcp__notion__search: 'deferred',
          },
        },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a-mcp-030');
    host.emitStepStart(agent);

    const loader = host.loaderFor(agent);
    assert.ok(loader !== undefined);
    assert.equal(loader.host, 'independent');

    const denied = host.denyByAgent.get('a-mcp-030');
    assert.equal(denied.has('mcp__notion__load_tools'), false, 'per-server MCP loader must never be denied');
    assert.equal(denied.has('workflow'), true);
    assert.equal(denied.has('mcp__notion__search'), true);

    const res = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), res);
    assert.equal(res.status, 200);
    const body = JSON.parse(res.body);
    const std = body.presets.find(p => p.id === 'standard');
    assert.deepEqual(std.warnings.filter(w => w.includes('同类加载器')), [], 'per-server MCP loader must not trigger global passthrough conflict warning');
    const mcpLoaderRow = std.rows.find(t => t.name === 'mcp__notion__load_tools');
    assert.equal(mcpLoaderRow?.state, 'resident');
    assert.equal(mcpLoaderRow?.configuredState, 'deferred');
    assert.equal(mcpLoaderRow?.conflictLoader, true);
    assert.equal(mcpLoaderRow?.slimEligible, false);
    assert.equal(mcpLoaderRow?.slimIneligibleReason, 'conflict-loader');
  } finally {
    host.dispose();
  }
});

test('POST /summaries/draft skips single-tool cluster hints, prefers live draft clusterHints, and forwards read-only siblingTools', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: { workflow: 'deferred', subagent: 'deferred', bash: 'deferred' },
        },
      },
    },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a-draft-ctx');
    const route = host.routes[0];
    // Persist an older disk hint for multi-agent and bash (single-tool deferred cluster).
    const put = fakeResponse();
    await route.handler(
      fakeRequest('PUT', '/api/plugins/tool-governance/summaries', {
        clusters: { 'multi-agent': 'disk multi-agent hint', core: 'disk core hint' },
      }),
      put,
    );
    assert.equal(put.status, 200);

    const seenPayloads = [];
    const origGet = host.ctx.get.bind(host.ctx);
    host.ctx.get = name => {
      if (name === 'llm') {
        return {
          async *stream(options) {
            seenPayloads.push(JSON.parse(options.messages[0].content[0].text));
            if (seenPayloads.length === 1) {
              // Even if the model tries to return a hint for 1-tool `core`, backend must drop it.
              yield {
                type: 'text-delta',
                text: JSON.stringify({
                  tools: { workflow: 'Orchestrate multi-agent workflow', subagent: 'Spawn isolated subagent', bash: 'Run shell command' },
                  clusters: { 'multi-agent': 'Delegate or orchestrate subagents', core: 'Should be dropped for 1-tool cluster' },
                }),
              };
            } else {
              // Single-row redraft with siblingTools: model returns sibling too, backend must ignore sibling.
              yield {
                type: 'text-delta',
                text: JSON.stringify({
                  workflow: 'Run JS workflow across agents',
                  subagent: 'Must not be returned for read-only sibling',
                }),
              };
            }
            yield { type: 'finish', reason: { kind: 'stop' } };
          },
        };
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'm1' }) };
      return origGet(name);
    };

    // 1. Batch draft with live frontend clusterHints override + clusterToolCounts.
    const batchRes = fakeResponse();
    await route.handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', {
        preset: 'standard',
        names: ['workflow', 'subagent', 'bash'],
        includeClusterHints: true,
        clusterHints: { 'multi-agent': 'live unsaved multi-agent hint', core: 'live core hint' },
        clusterToolCounts: { 'multi-agent': 2, core: 1 },
      }),
      batchRes,
    );
    assert.equal(batchRes.status, 200);
    const batchBody = JSON.parse(batchRes.body);
    assert.deepEqual(batchBody.clusterHints, { 'multi-agent': 'Delegate or orchestrate subagents' });
    const multiPayload = seenPayloads[0].find(c => c.clusterId === 'multi-agent');
    const corePayload = seenPayloads[0].find(c => c.clusterId === 'core');
    assert.equal(multiPayload.clusterHint, 'live unsaved multi-agent hint');
    assert.equal(multiPayload.draftClusterHint, true);
    assert.equal(corePayload.clusterHint, undefined, '1-tool deferred cluster must not inject clusterHint into context');
    assert.equal(corePayload.draftClusterHint, undefined, '1-tool deferred cluster must not request cluster hint drafting');

    // 2. Single-row redraft passes siblingTools + live clusterHints and ignores sibling in output.
    const singleRes = fakeResponse();
    await route.handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', {
        preset: 'standard',
        names: ['workflow'],
        clusterHints: { 'multi-agent': 'live unsaved multi-agent hint' },
        clusterToolCounts: { 'multi-agent': 2 },
        siblingTools: [{ name: 'subagent', summary: 'Spawn isolated subagent' }],
      }),
      singleRes,
    );
    assert.equal(singleRes.status, 200);
    const singleBody = JSON.parse(singleRes.body);
    assert.deepEqual(singleBody.drafts, { workflow: 'Run JS workflow across agents' });
    assert.equal(seenPayloads[1][0].clusterHint, 'live unsaved multi-agent hint');
    assert.deepEqual(seenPayloads[1][0].siblingTools, [{ name: 'subagent', summary: 'Spawn isolated subagent' }]);
  } finally {
    host.dispose();
  }
});

test('POST /slim-descriptions/draft retries oversized items once and never silently hard-truncates', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { bash: 'slim', read: 'slim' } } },
    },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a-slim-retry');
    const route = host.routes[0];
    const calls = [];
    const origGet = host.ctx.get.bind(host.ctx);
    host.ctx.get = name => {
      if (name === 'llm') {
        return {
          async *stream(options) {
            calls.push(options);
            if (calls.length === 1) {
              // First pass: both bash (120 chars) and read (130 chars) exceed maxLength 100.
              yield {
                type: 'text-delta',
                text: JSON.stringify({
                  bash: 'Run shell commands in the workspace. '.repeat(4).trim(),
                  read: 'Read file lines with offset and limit. '.repeat(4).trim(),
                }),
              };
            } else {
              // Shrink pass: bash fits (<= 100), read is still over (110 chars) — must NOT be hard-truncated.
              yield {
                type: 'text-delta',
                text: JSON.stringify({
                  bash: 'Run workspace shell commands; avoid destructive ops.',
                  read: 'Read text or media files by absolute path with optional line offsets and limits; never read secrets or binaries.',
                }),
              };
            }
            yield { type: 'finish', reason: { kind: 'stop' } };
          },
        };
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'm1' }) };
      return origGet(name);
    };

    const res = fakeResponse();
    await route.handler(
      fakeRequest('POST', '/api/plugins/tool-governance/slim-descriptions/draft', {
        preset: 'standard',
        names: ['bash', 'read'],
        maxLength: 100,
      }),
      res,
    );
    assert.equal(res.status, 200);
    assert.equal(calls.length, 2, 'oversized pass-1 entries must trigger exactly one shrink retry');
    const body = JSON.parse(res.body);
    assert.equal(body.drafts.bash, 'Run workspace shell commands; avoid destructive ops.');
    assert.equal(
      body.drafts.read,
      'Read text or media files by absolute path with optional line offsets and limits; never read secrets or binaries.',
      'still-oversized entry after shrink retry must be returned intact without hard truncation',
    );
    assert.deepEqual(body.overLimit, ['read']);
  } finally {
    host.dispose();
  }
});

test('hot-reloading the plugin with multiple live Agents never leaks a zombie mask or loader', async () => {
  const host = makeHost({
    tools: ['bash', 'read', 'edit', 'subagent', 'read_image', 'browser_tabs', 'wait_agent', 'workflow'],
    strictOwnLayerCollisions: true,
    stackedRestricts: true,
    exposeToolsLookup: true,
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          subagents: 'all',
          tools: {
            subagent: 'deferred',
            read_image: 'deferred',
            browser_tabs: 'deferred',
            wait_agent: 'deferred',
            workflow: 'deferred',
          },
        },
      },
    },
  });
  let sessionEvents = [];
  let delayReadEvents = false;
  try {
    // Instance 1 attaches to a main Agent (with async readEvents) and a governed subagent (exact d11f31b5 shape).
    apply(host.ctx, {});
    const main = await host.createAgentAsync('main-hot', {
      readEvents: async () => {
        if (delayReadEvents) await new Promise(resolve => setTimeout(resolve, 15));
        return sessionEvents;
      },
    });
    const child = await host.createAgentAsync('sub-hot', { origin: 'subagent', depth: 1 });
    host.emitStepStart(main);
    host.emitStepStart(child);

    // Unlock subagent before HMR reload, matching session-d11f31b5 seq 191.
    const firstLoad = await host.loaderFor(main).execute({ names: ['subagent'] }, { agent: main });
    assert.equal(firstLoad.ok, true);
    assert.equal(host.visibleNames(main).includes('subagent'), true);
    assert.equal(host.visibleNames(main).includes('read_image'), false);
    sessionEvents = [
      { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: JSON.stringify({ names: ['subagent'] }) } },
      { type: 'tool/result', data: { message: { source: { callId: 'c1' }, isError: false, content: [{ type: 'text', text: JSON.stringify(firstLoad) }] } } },
    ];

    // Dispose instance 1 (LIFO teardown with 2 live governed Agents) and let microtasks settle.
    host.disposePlugin();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(host.denyByAgent.has(main.id), false, 'disposed plugin must leave no zombie deny mask on main Agent');
    assert.equal(host.denyByAgent.has(child.id), false, 'disposed plugin must leave no zombie deny mask on subagent');
    assert.equal(host.loaderFor(main), undefined, 'disposed plugin must unregister tg_load_tools on main Agent');
    assert.equal(host.loaderFor(child), undefined, 'disposed plugin must unregister tg_load_tools on subagent');
    assert.equal(host.sections.length, 0, 'disposed plugin must unregister catalog section cleanly');
    assert.equal(host.listenerCount('tools/change'), 0);
    assert.equal(host.listenerCount('system-prompt/assemble'), 0);
    assert.equal(host.listenerCount('step/start'), 0);
    assert.equal(host.listenerCount('agent/created'), 0);

    // Mount instance 2 while main's async readEvents() lags behind child's attach and refreshAllWarm().
    const callsBeforeReload = host.restrictCalls.length;
    delayReadEvents = true;
    apply(host.ctx, {});
    await new Promise(resolve => setTimeout(resolve, 45));

    assert.equal(
      host.logs.some(line => line.includes('already registered')),
      false,
      `new plugin instance must not collide with a zombie loader: ${host.logs.join(' | ')}`,
    );
    const reloadMainMasks = host.restrictCalls.slice(callsBeforeReload).filter(call => call.agent === main.id);
    assert.equal(
      reloadMainMasks.some(call => call.deny.includes('subagent')),
      false,
      'initializing main Agent must not receive a premature mask denying already-loaded subagent',
    );
    assert.equal(host.visibleNames(main).includes('subagent'), true, 'previously loaded subagent must stay visible after reload');
    const reloadedCatalog = host.catalog(main);
    assert.match(reloadedCatalog, /\bread_image\b/, 'reloaded catalog must keep folded tools instead of shrinking to loaded-only');
    assert.match(reloadedCatalog, /\bbrowser_tabs\b/);
    assert.match(reloadedCatalog, /\bwait_agent\b/);

    // Subsequent tg_load_tools calls must truly expose the unlocked tools on the Agent.
    const loadImg = await host.loaderFor(main).execute({ names: ['read_image'] }, { agent: main });
    assert.equal(loadImg.ok, true);
    assert.deepEqual(loadImg.loaded, ['read_image']);
    assert.equal(host.visibleNames(main).includes('read_image'), true, 'read_image must be visible after reload + load');

    const loadWait = await host.loaderFor(main).execute({ names: ['browser_tabs', 'wait_agent'] }, { agent: main });
    assert.equal(loadWait.ok, true);
    assert.deepEqual(loadWait.loaded, ['browser_tabs', 'wait_agent']);
    assert.equal(host.visibleNames(main).includes('browser_tabs'), true);
    assert.equal(host.visibleNames(main).includes('wait_agent'), true);
  } finally {
    host.dispose();
  }
});

test('disposing the plugin while attachAgent is awaiting ensureWarm or restoreLoaded leaks nothing', async () => {
  const host = makeHost({
    strictOwnLayerCollisions: true,
    stackedRestricts: true,
    exposeToolsLookup: true,
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  let releaseWarm;
  let releaseReadEvents;
  const origAcquire = host.ctx.get('agentPresets').acquireScope;
  let blockWarm = true;
  host.ctx.get('agentPresets').acquireScope = async id => {
    if (blockWarm) {
      await new Promise(resolve => {
        releaseWarm = resolve;
      });
    }
    return origAcquire(id);
  };
  try {
    // 1. Dispose while awaiting ensureWarm.
    apply(host.ctx, {});
    const agentA = host.createAgent('a-in-flight-warm');
    await new Promise(resolve => setTimeout(resolve, 10));
    host.disposePlugin();
    releaseWarm?.();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(host.denyByAgent.has(agentA.id), false);
    assert.equal(host.loaderFor(agentA), undefined);
    assert.equal(host.sections.length, 0);

    // 2. Dispose while awaiting async restoreLoaded (readEvents).
    blockWarm = false;
    apply(host.ctx, {});
    const agentB = host.createAgent('a-in-flight-restore', {
      readEvents: () => new Promise(resolve => {
        releaseReadEvents = () => resolve([]);
      }),
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    host.disposePlugin();
    releaseReadEvents?.();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(host.denyByAgent.has(agentB.id), false);
    assert.equal(host.loaderFor(agentB), undefined);
    assert.equal(host.sections.length, 0);
  } finally {
    releaseWarm?.();
    releaseReadEvents?.();
    host.dispose();
  }
});

test('synchronous disposal inside prompt.section, restrict, or register leaves no leaked handles', async () => {
  // 1. Synchronous disposal triggered during prompt.section() in attachAgent.
  const hostSection = makeHost({
    strictOwnLayerCollisions: true,
    stackedRestricts: true,
    exposeToolsLookup: true,
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    const origSection = hostSection.ctx.get('systemPrompt').section;
    let triggerDispose = true;
    hostSection.ctx.get('systemPrompt').section = opts => {
      const dispose = origSection(opts);
      if (triggerDispose) {
        triggerDispose = false;
        hostSection.disposePlugin();
      }
      return dispose;
    };
    apply(hostSection.ctx, {});
    const agent = await hostSection.createAgentAsync('a-sync-section');
    assert.equal(hostSection.sections.length, 0, 'section registered right before sync disposal must be torn down');
    assert.equal(hostSection.denyByAgent.has(agent.id), false);
    assert.equal(hostSection.loaderFor(agent), undefined);
    assert.equal(hostSection.listenerCount('system-prompt/assemble'), 0);
  } finally {
    hostSection.dispose();
  }

  // 2. Synchronous disposal triggered by tools/change emitted inside restrict().
  const hostRestrict = makeHost({
    strictOwnLayerCollisions: true,
    stackedRestricts: true,
    exposeToolsLookup: true,
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(hostRestrict.ctx, {});
    const agent = await hostRestrict.createAgentAsync('a-sync-restrict');
    let disposeOnNextChange = true;
    hostRestrict.ctx.on('tools/change', () => {
      if (disposeOnNextChange) {
        disposeOnNextChange = false;
        hostRestrict.disposePlugin();
      }
    });
    const res = await hostRestrict.loaderFor(agent).execute({ names: ['workflow'] }, { agent });
    assert.equal(res.ok, false);
    assert.equal(hostRestrict.denyByAgent.has(agent.id), false, 'fresh restrict handle must be released when sync tools/change disposes plugin');
    assert.equal(hostRestrict.loaderFor(agent), undefined);
  } finally {
    hostRestrict.dispose();
  }

  // 3. Re-entrant tools/change from refreshPolicyIfNeeded() during attachAgent does not double-attach.
  const hostReentrant = makeHost({
    strictOwnLayerCollisions: true,
    stackedRestricts: true,
    exposeToolsLookup: true,
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    apply(hostReentrant.ctx, {});
    await hostReentrant.createAgentAsync('a-existing');
    // Modify policy on disk so the next attachAgent triggers refreshPolicyIfNeeded() -> adoptPolicyFromDisk() -> tools/change.
    writeFileSync(
      join(hostReentrant.dir, 'tool-governance.json'),
      JSON.stringify({
        schemaVersion: 1,
        presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
      }),
    );
    const second = await hostReentrant.createAgentAsync('a-reentrant');
    assert.equal(
      hostReentrant.logs.some(line => line.includes('already registered')),
      false,
      `refreshPolicyIfNeeded re-entry must not double-attach: ${hostReentrant.logs.join(' | ')}`,
    );
    assert.equal(hostReentrant.loaderFor(second) !== undefined, true);
  } finally {
    hostReentrant.dispose();
  }
});

test('tg_load_tools verifies post-load visibility, rolls back externally hidden targets, filters guidance, and supports partial success', async () => {
  const host = makeHost({
    tools: ['bash', 'read', 'edit', 'workflow', 'web_fetch', 'subagent'],
    stackedRestricts: true,
    exposeToolsLookup: true,
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: { workflow: 'deferred', web_fetch: 'deferred', subagent: 'deferred' },
        },
      },
    },
  });
  host.definitions.get('workflow').guidance = { section: 'tool:workflow', text: 'WORKFLOW_GUIDE' };
  host.definitions.get('web_fetch').guidance = { section: 'tool:web_fetch', text: 'WEBFETCH_GUIDE' };
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a-ext-restrict');
    host.emitStepStart(agent);

    // Another plugin independently restricts `workflow` and `subagent` after governance masked them.
    const disposeExternal = agent.ctx.tools.restrict({ deny: ['workflow', 'subagent'] });

    // Full-batch invisible load must roll back cleanly and must not persist a fallback state file.
    const allHidden = await host.loaderFor(agent).execute({ names: ['subagent'] }, { agent });
    assert.equal(allHidden.ok, false);
    assert.deepEqual(allHidden.loaded, []);
    assert.equal(allHidden.rejected[0].name, 'subagent');
    assert.equal(allHidden.rejected[0].reason, 'failed');
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(existsSync(join(host.dir, 'tool-governance-state.json')), false, 'fully failed load must not persist loaded state');

    // Mixed batch: workflow stays hidden (no guidance, rolled back), web_fetch succeeds (guidance delivered).
    const res = await host.loaderFor(agent).execute({ names: ['workflow', 'web_fetch'] }, { agent });
    assert.equal(res.ok, false, 'batch with an externally hidden tool must report ok:false');
    assert.deepEqual(res.loaded, ['web_fetch'], 'genuinely exposed tools in the same batch still succeed');
    assert.equal(res.rejected.length, 1);
    assert.equal(res.rejected[0].name, 'workflow');
    assert.equal(res.rejected[0].reason, 'failed');
    assert.match(res.rejected[0].message, /did not appear/i);
    assert.equal(res.available.includes('workflow'), false, 'unavailable target must not be recommended in available');
    assert.deepEqual(res.guidance, [{ section: 'tool:web_fetch', text: 'WEBFETCH_GUIDE' }], 'guidance must only be delivered for actually visible tools');
    assert.equal(host.visibleNames(agent).includes('web_fetch'), true);
    assert.equal(host.visibleNames(agent).includes('workflow'), false);

    // Persisted fallback store must record only the actually visible tool.
    await new Promise(resolve => setTimeout(resolve, 15));
    const store = JSON.parse(readFileSync(join(host.dir, 'tool-governance-state.json'), 'utf8'));
    assert.deepEqual(store[agent.session.id], ['web_fetch']);

    // workflow was promoted to upstreamHidden so it no longer appears in the catalog or returns alreadyLoaded.
    assert.doesNotMatch(host.catalog(agent), /\bworkflow\b/);
    const retry = await host.loaderFor(agent).execute({ names: ['workflow'] }, { agent });
    assert.equal(retry.ok, false);
    assert.deepEqual(retry.alreadyLoaded, []);
    assert.equal(retry.rejected[0].name, 'workflow');

    disposeExternal();
  } finally {
    host.dispose();
  }
});

test('modern PTC host with tools.visible() verifies post-load binding visibility', async () => {
  const host = makeHost({
    kind: 'ptc',
    realPtcRoot: true,
    exposeToolsLookup: true,
    stackedRestricts: true,
    tools: ['bash', 'read', 'edit', 'workflow', 'web_fetch'],
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a-modern-ptc');
    host.emitStepStart(agent);

    const disposeExternal = agent.ctx.tools.restrict({ deny: ['workflow'] });
    const res = await host.loaderFor(agent).execute({ names: ['workflow', 'web_fetch'] }, { agent });
    assert.equal(res.ok, false);
    assert.deepEqual(res.loaded, ['web_fetch']);
    assert.equal(res.rejected[0].name, 'workflow');
    assert.equal(res.rejected[0].reason, 'failed');
    disposeExternal();
  } finally {
    host.dispose();
  }
});

test('tg_load_tools refuses to report alreadyLoaded when a previously unlocked tool is later hidden upstream', async () => {
  const host = makeHost({
    tools: ['bash', 'read', 'edit', 'workflow', 'web_fetch'],
    stackedRestricts: true,
    exposeToolsLookup: true,
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: { workflow: 'deferred', web_fetch: 'deferred' },
        },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a-withdrawn-after-load');
    host.emitStepStart(agent);

    const first = await host.loaderFor(agent).execute({ names: ['workflow'] }, { agent });
    assert.equal(first.ok, true);
    assert.equal(host.visibleNames(agent).includes('workflow'), true);

    // Upstream restricts `workflow` later in the same session.
    const disposeExternal = agent.ctx.tools.restrict({ deny: ['workflow'] });
    assert.equal(host.visibleNames(agent).includes('workflow'), false);

    const second = await host.loaderFor(agent).execute({ names: ['workflow'] }, { agent });
    assert.equal(second.ok, false);
    assert.deepEqual(second.alreadyLoaded, []);
    assert.equal(second.rejected.length, 1);
    assert.equal(second.rejected[0].name, 'workflow');
    assert.equal(second.rejected[0].reason, 'failed');
    assert.match(second.rejected[0].message, /no longer exposed/i);

    disposeExternal();
  } finally {
    host.dispose();
  }
});

test('deferred tool uninstalled mid-session drops out promptly without being misclassified as upstreamHidden', async () => {
  const host = makeHost({
    tools: ['bash', 'read', 'edit', 'workflow', 'web_fetch'],
    exposeToolsLookup: true,
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: { workflow: 'deferred', web_fetch: 'deferred' },
        },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a-uninstall-deferred');
    host.emitStepStart(agent);
    assert.match(host.catalog(agent), /\bworkflow\b/);

    // Uninstall workflow from the host registry while it is deferred and masked.
    host.definitions.delete('workflow');
    host.emit('tools/change');
    assert.doesNotMatch(host.catalog(agent), /\bworkflow\b/, 'uninstalled deferred tool must not linger via everVisible');
    assert.equal(host.denyByAgent.get(agent.id)?.has('workflow') ?? false, false);

    // GET /state must report workflow as stale, NOT upstream-managed.
    const res = fakeResponse();
    await host.routes[0].handler(fakeRequest('GET', '/api/plugins/tool-governance/state'), res);
    assert.equal(res.status, 200);
    const stateBody = JSON.parse(res.body);
    const std = stateBody.presets.find(p => p.id === 'standard');
    const row = std.rows.find(r => r.name === 'workflow');
    assert.equal(row.stale, true, 'uninstalled tool must be marked stale');
    assert.equal(row.upstream, false, 'uninstalled tool must not be misclassified as upstream-managed');
  } finally {
    host.dispose();
  }
});

test('older PTC host without tools.visible() skips post-load visibility rollback even with ownLayer and preset reselection', async () => {
  const host = makeHost({
    kind: 'ptc',
    realPtcRoot: false,
    exposeToolsLookup: false,
    ownLayer: ['custom_own'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: { workflow: 'deferred', web_fetch: 'deferred' },
        },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const agent = await host.createAgentAsync('a-legacy-ptc');
    host.emitStepStart(agent);

    // Re-selecting the preset while tg_load_tools and ownLayer sit alongside run_code must keep PTC view detection intact.
    host.emit('agent-preset/selected', agent.session.id, 'standard');
    const res = await host.loaderFor(agent).execute({ names: ['workflow'] }, { agent });
    assert.equal(res.ok, true);
    assert.deepEqual(res.loaded, ['workflow']);
    assert.equal(host.bindingsOf(agent).includes('workflow'), true);
  } finally {
    host.dispose();
  }
});

test('auxiliary-model configure controls reach summary and slim drafting, while the off retry bypasses it', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', read: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    await host.createAgentAsync('a1');
    const route = host.routes[0];
    const aux = makeFakeAuxiliaryModel();
    const configureCalls = [];
    aux.service.select = async () => ({
      route: { provider: 'aux', model: 'aux-flash' },
      configure(controls, info) {
        configureCalls.push({ controls, info });
        const lowest = info?.reasoning?.efforts?.[0]?.id;
        return lowest === undefined ? controls : { ...controls, reasoningEffort: lowest };
      },
    });

    const prepared = [];
    const plain = [];
    let emptyPrepared = false;
    const fakeLlm = {
      async prepareCall(config, signal, configure) {
        const { provider, model, ...controls } = config;
        const chosen = configure(
          { ...controls },
          { reasoning: { efforts: [{ id: 'lowest', name: 'Lowest' }] } },
        );
        const call = {
          config: { ...chosen, provider, model },
          stream(options) {
            prepared.push({ config, signal, options });
            const text = emptyPrepared
              ? ''
              : JSON.stringify({ workflow: '编排多代理流程。', read: '按路径读取文件内容。' });
            return (async function* () {
              if (text.length === 0) yield { type: 'reasoning-delta', text: 'thinking' };
              else yield { type: 'text-delta', index: 0, text };
              yield { type: 'finish', reason: { kind: 'stop' } };
            })();
          },
        };
        return call;
      },
      async *stream(options) {
        plain.push(options);
        yield { type: 'text-delta', index: 0, text: JSON.stringify({ workflow: '回退摘要' }) };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
    const originalGet = host.ctx.get;
    host.ctx.get = name => (name === 'llm'
      ? fakeLlm
      : name === 'auxiliaryModel'
        ? aux.service
        : originalGet(name));

    // Summary drafting: host configure applies the declared lowest effort.
    const drawn = fakeResponse();
    await route.handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }),
      drawn,
    );
    assert.equal(drawn.status, 200);
    assert.equal(JSON.parse(drawn.body).drafts.workflow, '编排多代理流程');
    assert.equal(configureCalls.length, 1);
    assert.equal(prepared.length, 1);
    assert.equal('signal' in prepared[0].config, false, 'prepareCall must not receive an AbortSignal in its config');
    assert.equal('system' in prepared[0].config, false, 'prompt fields belong on stream()');
    assert.equal(prepared[0].options.reasoningEffort, 'lowest');
    assert.equal(prepared[0].options.temperature, 0.2);
    assert.equal(prepared[0].options.maxTokens, 1600);
    assert.equal(prepared[0].options.purpose, 'tool-governance-summaries');
    assert.equal(configureCalls[0].controls.provider, undefined);

    // Slim drafting uses the same configure path.
    const slim = fakeResponse();
    await route.handler(
      fakeRequest('POST', '/api/plugins/tool-governance/slim-descriptions/draft', {
        preset: 'standard',
        names: ['read'],
        maxLength: 200,
      }),
      slim,
    );
    assert.equal(slim.status, 200);
    assert.equal(JSON.parse(slim.body).drafts.read, '按路径读取文件内容。');
    assert.equal(configureCalls.length, 2);
    assert.equal(prepared.length, 2);
    assert.equal(prepared[1].options.reasoningEffort, 'lowest');
    assert.equal(prepared[1].options.purpose, 'tool-governance-slim');

    // The empty-reply retry forces reasoningEffort off without configure.
    emptyPrepared = true;
    const retried = fakeResponse();
    await route.handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }),
      retried,
    );
    assert.equal(retried.status, 200);
    assert.equal(JSON.parse(retried.body).drafts.workflow, '回退摘要');
    assert.equal(prepared.length, 3, 'first attempt still uses prepareCall');
    assert.equal(plain.length, 1, 'forced-off retry uses the plain stream');
    assert.equal(plain[0].reasoningEffort, 'off');
    assert.equal(configureCalls.length, 3);

    // The non-enumerable control selector never leaks into JSON replies.
    const listed = fakeResponse();
    await route.handler(fakeRequest('GET', '/api/plugins/tool-governance/summaries'), listed);
    assert.equal(listed.status, 200);
    const listedBody = JSON.parse(listed.body);
    assert.equal(listedBody.draft.source, 'auxiliary');
    assert.equal(Object.hasOwn(listedBody.draft, 'configure'), false);
  } finally {
    host.dispose();
  }
});

test('H-01: agent/created listener returns a Promise that resolves after governance masks are applied', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    const captured = [];
    const origOn = host.ctx.on;
    host.ctx.on = (event, fn) => {
      if (event === 'agent/created') captured.push(fn);
      return origOn(event, fn);
    };
    apply(host.ctx, {});
    assert.equal(captured.length, 1);

    const agent = {
      id: 'awaitable-1',
      session: { id: 'session-awaitable-1', header: { depth: 0 } },
      ctx: host.ctx,
    };
    const ret = captured[0]({ agent });
    assert.equal(typeof ret?.then, 'function', 'agent/created must return a Promise so the host can await attachAgent');
    await ret;
  } finally {
    host.dispose();
  }
});

test('H-02: post-initialize disk corruption fails closed to last-good policy instead of passthrough', async () => {
  // Start uninitialized (no policy file on disk).
  const host = makeHost({});
  try {
    apply(host.ctx, {});
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await host.routes[0].handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return res;
    };

    const init = await call('POST', '/initialize', {
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } },
    });
    assert.equal(init.status, 200);

    // Corrupt the policy file on disk after initialize succeeded.
    writeFileSync(join(host.dir, 'tool-governance.json'), '{corrupted-json');

    // A new agent must still receive the last-good in-memory governance policy (fail closed), NOT passthrough!
    const agent = await host.createAgentAsync('after-corrupt');
    assert.equal(host.visibleNames(agent).includes('workflow'), false, 'last-good policy must keep workflow deferred');
  } finally {
    host.dispose();
  }
});

test('H-04 (D1): committed session freezes visible tools against mid-session tightening while new sessions apply it', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await host.routes[0].handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return res;
    };

    const committed = await host.createAgentAsync('committed-1');
    const uncommitted = await host.createAgentAsync('uncommitted-1');
    assert.equal(host.visibleNames(committed).includes('web_fetch'), true);
    assert.equal(host.visibleNames(uncommitted).includes('web_fetch'), true);

    // Commit first session via step/start; leave second uncommitted.
    host.emitStepStart(committed);

    // Tighten policy: defer web_fetch and disable edit.
    const saved = await call('PUT', '/presets/standard', {
      mode: 'governance',
      tools: { workflow: 'deferred', web_fetch: 'deferred', edit: 'disabled' },
    });
    assert.equal(saved.status, 200);

    // Committed session keeps its pinned visible tools (no mid-session tool-removal).
    assert.equal(host.visibleNames(committed).includes('web_fetch'), true);
    assert.equal(host.visibleNames(committed).includes('edit'), true);
    // Uncommitted session and new sessions apply tightened policy immediately.
    assert.equal(host.visibleNames(uncommitted).includes('web_fetch'), false);
    assert.equal(host.visibleNames(uncommitted).includes('edit'), false);
    const fresh = await host.createAgentAsync('fresh-after-tighten');
    assert.equal(host.visibleNames(fresh).includes('web_fetch'), false);
    assert.equal(host.visibleNames(fresh).includes('edit'), false);
  } finally {
    host.dispose();
  }
});

test('Review #1 (D1): mid-session tightening keeps committed catalog/guidance intact, skips passthrough loader injection, and keeps Turn 2 unlocked tools stable', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { workflow: 'deferred' } },
        minimal: { mode: 'passthrough', tools: {} },
      },
    },
  });
  host.definitions.get('workflow').guidance = { section: 'tool:workflow', text: 'WORKFLOW_GUIDE' };
  host.definitions.get('web_fetch').guidance = { section: 'tool:web_fetch', text: 'WEBFETCH_GUIDE' };
  host.definitions.get('edit').guidance = { section: 'tool:edit', text: 'EDIT_GUIDE' };
  try {
    apply(host.ctx, {});
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await host.routes[0].handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return res;
    };

    const gov = await host.createAgentAsync('gov-committed');
    const catalogBefore = host.catalog(gov);
    assert.match(catalogBefore, /workflow/);
    assert.doesNotMatch(catalogBefore, /web_fetch/);
    const turn1 = await host.assemble({
      sections: [
        { name: 'tool:workflow', text: 'WORKFLOW_GUIDE' },
        { name: 'tool:web_fetch', text: 'WEBFETCH_GUIDE' },
        { name: 'tool:edit', text: 'EDIT_GUIDE' },
      ],
    }, { agent: gov });
    assert.equal(turn1.sections.find(s => s.name === 'tool:workflow').text, '');
    assert.equal(turn1.sections.find(s => s.name === 'tool:web_fetch').text, 'WEBFETCH_GUIDE');
    assert.equal(turn1.sections.find(s => s.name === 'tool:edit').text, 'EDIT_GUIDE');

    // Unlock workflow on Turn 1, then run Turn 2 step/start & tighten visible tools mid-session.
    const unlocked = await loader(host, gov).execute({ names: ['workflow'] }, { agent: gov });
    assert.equal(unlocked.ok, true);
    host.emitStepStart(gov);
    const tightened = await call('PUT', '/presets/standard', {
      mode: 'governance',
      tools: { workflow: 'deferred', web_fetch: 'deferred', edit: 'disabled' },
    });
    assert.equal(tightened.status, 200);

    // 1. Committed catalog must stay byte-for-byte identical (no newly-deferred pinned web_fetch, and Turn 2 unlocked workflow still present).
    assert.equal(host.catalog(gov), catalogBefore);
    // 2. Visible tools (web_fetch, edit) keep their tool:* guidance unblanked, while unlocked workflow stays blanked on leading-only route.
    const turn2 = await host.assemble({
      sections: [
        { name: 'tool:workflow', text: 'WORKFLOW_GUIDE' },
        { name: 'tool:web_fetch', text: 'WEBFETCH_GUIDE' },
        { name: 'tool:edit', text: 'EDIT_GUIDE' },
      ],
    }, { agent: gov });
    assert.equal(turn2.sections.find(s => s.name === 'tool:workflow').text, '');
    assert.equal(turn2.sections.find(s => s.name === 'tool:web_fetch').text, 'WEBFETCH_GUIDE');
    assert.equal(turn2.sections.find(s => s.name === 'tool:edit').text, 'EDIT_GUIDE');

    // 3. Switching a committed passthrough session to governance with deferred tools must NOT inject loader, catalog, or blank guidance.
    host.setPreset('minimal');
    const pt = await host.createAgentAsync('pt-committed');
    await host.assemble({ sections: [{ name: 'tool:workflow', text: 'WORKFLOW_GUIDE' }] }, { agent: pt });
    const ptSwitched = await call('PUT', '/presets/minimal', {
      mode: 'governance',
      tools: { workflow: 'deferred', edit: 'disabled' },
    });
    assert.equal(ptSwitched.status, 200);
    assert.equal(host.loaderFor(pt), undefined, 'committed passthrough session must not register tg_load_tools for zero loadable tools');
    assert.equal(host.catalog(pt), '', 'committed passthrough session must not inject a bogus catalog');
    assert.equal(host.visibleNames(pt).includes('workflow'), true);
    assert.equal(host.visibleNames(pt).includes('edit'), true);
    const ptTurn2 = await host.assemble({ sections: [{ name: 'tool:workflow', text: 'WORKFLOW_GUIDE' }] }, { agent: pt });
    assert.equal(ptTurn2.sections.find(s => s.name === 'tool:workflow').text, 'WORKFLOW_GUIDE');
  } finally {
    host.dispose();
  }
});

test('Review #2 (D1 resume): restoreLoaded pins all header-declared tools against disabled/preset-only while keeping event-replayed unlocks in loaded and catalog', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: {
          mode: 'governance',
          tools: { bash: 'disabled', workflow: 'deferred', web_fetch: 'deferred', subagent: 'deferred' },
        },
        minimal: { mode: 'preset-only', keep: [] },
      },
    },
  });
  host.definitions.get('bash').guidance = { section: 'tool:bash', text: 'BASH_GUIDE' };
  host.definitions.get('workflow').guidance = { section: 'tool:workflow', text: 'WORKFLOW_GUIDE' };
  host.definitions.get('web_fetch').guidance = { section: 'tool:web_fetch', text: 'WEBFETCH_GUIDE' };
  try {
    apply(host.ctx, {});
    const resumedGov = await host.createAgentAsync('resumed-gov', {
      requestHeader: { tools: [{ name: 'bash' }, { name: 'workflow' }, { name: 'web_fetch' }, { name: 'tg_load_tools' }] },
      events: [
        { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["web_fetch"]}' } },
        { type: 'tool/result', data: { message: { source: { callId: 'c1' }, isError: false, content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['web_fetch'] }) }] } } },
      ],
    });
    // bash (now disabled) and workflow (header-only) stay visible via pinned; web_fetch stays visible via loaded; only subagent is denied.
    assert.deepEqual([...host.denyByAgent.get('resumed-gov')], ['subagent']);
    // Catalog excludes header-pinned workflow but retains unlocked web_fetch and masked subagent.
    assert.doesNotMatch(host.catalog(resumedGov), /\bworkflow\b/);
    assert.match(host.catalog(resumedGov), /\bweb_fetch\b/);
    assert.match(host.catalog(resumedGov), /\bsubagent\b/);
    // Guidance stays visible for pinned bash/workflow and hidden for unlocked web_fetch on leading-only route.
    const assembled = await host.assemble({
      sections: [
        { name: 'tool:bash', text: 'BASH_GUIDE' },
        { name: 'tool:workflow', text: 'WORKFLOW_GUIDE' },
        { name: 'tool:web_fetch', text: 'WEBFETCH_GUIDE' },
      ],
    }, { agent: resumedGov });
    assert.equal(assembled.sections.find(s => s.name === 'tool:bash').text, 'BASH_GUIDE');
    assert.equal(assembled.sections.find(s => s.name === 'tool:workflow').text, 'WORKFLOW_GUIDE');
    assert.equal(assembled.sections.find(s => s.name === 'tool:web_fetch').text, '');

    // Resuming under preset-only must also keep header-declared global tools visible (no tool-removal).
    host.setPreset('minimal');
    const resumedPresetOnly = await host.createAgentAsync('resumed-po', {
      requestHeader: { tools: [{ name: 'bash' }, { name: 'workflow' }] },
      events: [],
    });
    assert.equal(host.visibleNames(resumedPresetOnly).includes('bash'), true);
    assert.equal(host.visibleNames(resumedPresetOnly).includes('workflow'), true);
    assert.equal(host.visibleNames(resumedPresetOnly).includes('web_fetch'), false);
  } finally {
    host.dispose();
  }
});

test('Review #3: POST /presets/:id/clean-stale returns 409 on corrupt or future-schema policy file without overwriting disk', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { ghost_tool: 'deferred', workflow: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, {});
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await host.routes[0].handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return res;
    };
    const policyPath = join(host.dir, 'tool-governance.json');

    // Syntactically corrupt policy on disk after initial adoption -> 409, untouched bytes.
    writeFileSync(policyPath, '{corrupted-policy');
    const corruptRes = await call('POST', '/presets/standard/clean-stale');
    assert.equal(corruptRes.status, 409);
    assert.equal(readFileSync(policyPath, 'utf8'), '{corrupted-policy');

    // Future schemaVersion policy on disk -> 409, untouched bytes.
    const futureJson = JSON.stringify({ schemaVersion: 99, presets: {} });
    writeFileSync(policyPath, futureJson);
    const futureRes = await call('POST', '/presets/standard/clean-stale');
    assert.equal(futureRes.status, 409);
    assert.equal(readFileSync(policyPath, 'utf8'), futureJson);
  } finally {
    host.dispose();
  }
});

test('M-01 / M-02 / M-06: concurrent HTTP writes serialize without lost updates, corrupt stores return 409, oversized bodies return 413, and errors redact paths', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'passthrough', tools: {} },
        minimal: { mode: 'passthrough', tools: {} },
      },
    },
  });
  try {
    apply(host.ctx, {});
    const call = async (method, path, body) => {
      const res = fakeResponse();
      await host.routes[0].handler(fakeRequest(method, `/api/plugins/tool-governance${path}`, body), res);
      return res;
    };

    // Concurrent writes to two different presets must both survive in tool-governance.json.
    const [r1, r2] = await Promise.all([
      call('PUT', '/presets/standard', { mode: 'governance', tools: { workflow: 'deferred' } }),
      call('PUT', '/presets/minimal', { mode: 'governance', tools: { web_fetch: 'deferred' } }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    const saved = JSON.parse(readFileSync(join(host.dir, 'tool-governance.json'), 'utf8'));
    assert.equal(saved.presets.standard.tools.workflow, 'deferred');
    assert.equal(saved.presets.minimal.tools.web_fetch, 'deferred');

    // Corrupt summaries / draft stores return 409 instead of overwriting.
    writeFileSync(join(host.dir, 'tool-governance-summaries.json'), '{bad');
    const sumRes = await call('PUT', '/summaries', { entries: { workflow: '测试摘要' } });
    assert.equal(sumRes.status, 409);
    assert.equal(readFileSync(join(host.dir, 'tool-governance-summaries.json'), 'utf8'), '{bad');

    writeFileSync(join(host.dir, 'tool-governance-draft.json'), '{bad');
    const tierRes = await call('PUT', '/draft-tier', { lengthTier: 'compact' });
    assert.equal(tierRes.status, 409);
    assert.equal(readFileSync(join(host.dir, 'tool-governance-draft.json'), 'utf8'), '{bad');

    // Oversized body (> 1 MiB) returns 413.
    const bigRes = fakeResponse();
    const bigReq = {
      method: 'PUT',
      url: '/api/plugins/tool-governance/presets/standard',
      async *[Symbol.asyncIterator]() {
        yield Buffer.alloc(1024 * 1024 + 64, 0x61);
      },
    };
    await host.routes[0].handler(bigReq, bigRes);
    assert.equal(bigRes.status, 413);

    // GET /summaries redacts local profile directory path in `file` and warnings.
    const getSum = await call('GET', '/summaries');
    assert.equal(getSum.status, 200);
    assert.equal(getSum.body.includes(host.home), false, 'response must redact local temp/home directory path');
  } finally {
    host.dispose();
  }
});

test('M-03: AI drafting caps concurrency at 3 (429) and aborts in-flight stream on client disconnect', async () => {
  const host = makeHost({
    policy: {
      schemaVersion: 1,
      presets: { standard: { mode: 'governance', tools: { workflow: 'deferred', web_fetch: 'deferred' } } },
    },
  });
  try {
    apply(host.ctx, { draftProvider: 'deepseek', draftModel: 'deepseek-chat' });
    const releases = [];
    const seenSignals = [];
    const fakeLlm = {
      stream(options) {
        seenSignals.push(options.signal);
        return (async function* () {
          await new Promise((resolve, reject) => {
            if (options.signal?.aborted) {
              reject(new Error('aborted'));
              return;
            }
            const onAbort = () => reject(new Error('aborted'));
            options.signal?.addEventListener('abort', onAbort, { once: true });
            releases.push(() => {
              options.signal?.removeEventListener('abort', onAbort);
              resolve();
            });
          });
          yield { type: 'text-delta', index: 0, text: JSON.stringify({ workflow: '流程编排' }) };
          yield { type: 'finish', reason: { kind: 'stop' } };
        })();
      },
    };
    const origGet = host.ctx.get;
    host.ctx.get = name => (name === 'llm' ? fakeLlm : origGet(name));

    const makeClosableRes = () => {
      const listeners = new Map();
      return {
        status: undefined,
        headers: undefined,
        body: '',
        writableEnded: false,
        on(ev, fn) {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev).add(fn);
        },
        off(ev, fn) {
          listeners.get(ev)?.delete(fn);
        },
        emit(ev) {
          for (const fn of [...(listeners.get(ev) ?? [])]) fn();
        },
        writeHead(status, headers) {
          this.status = status;
          this.headers = headers;
        },
        end(body) {
          this.body = body;
          this.writableEnded = true;
        },
      };
    };

    const startDraft = res => host.routes[0].handler(
      fakeRequest('POST', '/api/plugins/tool-governance/summaries/draft', { preset: 'standard', names: ['workflow'] }),
      res,
    );

    const res1 = makeClosableRes();
    const res2 = makeClosableRes();
    const res3 = makeClosableRes();
    const p1 = startDraft(res1);
    const p2 = startDraft(res2);
    const p3 = startDraft(res3);
    await new Promise(resolve => setTimeout(resolve, 15));

    // 4th concurrent draft hits the concurrency cap with HTTP 429.
    const res4 = makeClosableRes();
    await startDraft(res4);
    assert.equal(res4.status, 429);

    // Premature disconnect on res1 aborts its stream signal.
    res1.emit('close');
    assert.equal(seenSignals[0]?.aborted, true, 'premature client disconnect must abort in-flight LLM stream');

    while (releases.length > 0) releases.shift()();
    await Promise.allSettled([p1, p2, p3]);
    assert.equal(res2.status, 200);
    assert.equal(res3.status, 200);
  } finally {
    host.dispose();
  }
});

test('M-04 / M-05: shared guidance.section stays hidden until all contributors load, and empty sessionId is ignored', async () => {
  const host = makeHost({
    tools: [...CORE_TOOLS, 'share_a', 'share_b'],
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { share_a: 'deferred', share_b: 'deferred' } },
        minimal: { mode: 'passthrough', tools: {} },
      },
    },
  });
  try {
    host.definitions.set('share_a', { name: 'share_a', description: 'a', guidance: { section: 'shared:guide', text: 'Shared guidance' } });
    host.definitions.set('share_b', { name: 'share_b', description: 'b', guidance: { section: 'shared:guide', text: 'Shared guidance' } });
    apply(host.ctx, {});

    const agent = await host.createAgentAsync('shared-guide-1');
    const assembled0 = await host.assemble(
      { sections: [{ name: 'persona', text: 'hi', order: 1 }, { name: 'shared:guide', text: 'Shared guidance', order: 50 }] },
      { agent },
    );
    assert.equal(assembled0.sections.find(s => s.name === 'shared:guide')?.text, '', 'shared section blanked when both contributors deferred');

    // Empty sessionId in agent-preset/selected must be ignored (must not switch agent to minimal).
    host.emit('agent-preset/selected', '', 'minimal');
    host.emit('agent-preset/selected', null, 'minimal');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(host.visibleNames(agent).includes('share_a'), false);

    // Loading share_a (the first contributor, which previously got overwritten in Map<string, string>)
    // must deliver shared:guide inline once; loading share_b afterwards must not duplicate it.
    const toolLoader = loader(host, agent);
    const firstLoad = await toolLoader.execute({ names: ['share_a'] }, { agent });
    assert.equal(firstLoad.ok, true);
    assert.deepEqual(firstLoad.guidance, [{ section: 'shared:guide', text: 'Shared guidance' }]);

    const secondLoad = await toolLoader.execute({ names: ['share_b'] }, { agent });
    assert.equal(secondLoad.ok, true);
    assert.equal(secondLoad.guidance, undefined, 'shared guidance must be delivered at most once');
  } finally {
    host.dispose();
  }
});
