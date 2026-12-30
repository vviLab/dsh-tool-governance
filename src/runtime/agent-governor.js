/**
 * Agent governance runtime: preset scope warm-up cache, per-Agent masking,
 * frozen session exposure, slim resident shadowing, `tg_load_tools` lifecycle,
 * static prompt section withdrawal/release, and session load restoration.
 * @module tool-governance/runtime/agent-governor
 */
import { LOADER_TOOL, RESERVED_TOOL, presetPolicy, setOwn } from '../core/config.js';
import { buildClusters } from '../core/clusters.js';
import { createLoaderTool } from '../core/loader-tool.js';
import {
  catalogRetirementText,
  catalogText,
  governanceSets,
  hiddenStaticSections,
  isConflictLoader,
  isSubagent,
  presetOnlySets,
  sectionsForTools,
  shouldGovernAgent,
  summaryFor,
} from '../core/policy.js';
import { extractCompositionModules, resolvePresetCapability } from '../core/preset-capabilities.js';
import { describeTools } from '../core/scan.js';
import { LOADED_STATE_DEFINITION, materializeLoadedFold, replayLoads } from '../core/sessions.js';
import { hashSourceDescription, slimEntryStatus } from '../core/slim.js';
import {
  copySlimDefinition,
  definitionOf,
  definitionsIn,
  detectAgentView,
  hasDynamicDescription,
  isPtcRoot,
  namesOf,
  service,
  unwrapOrigin,
} from './host-tools.js';

const SLIM_QUIET_WINDOW_MS = 50;
const SLIM_MAX_WAIT_MS = 250;

/**
 * Create the Agent governor owning warm preset metadata caches and live Agent states.
 * @param {object} deps - runtime dependencies and state accessors.
 */
export function createAgentGovernor({
  ctx,
  tools,
  agentPresets,
  agents,
  promptService,
  capabilities,
  logger,
  loadedStore,
  catalogSummaries,
  presetCapabilities,
  runtime,
}) {
  const { canScan, canRestrict, canRegister, canPresets } = capabilities;
  /** @type {Map<string, object>} */
  const agentStates = new Map();
  /** Agent ids currently in synchronous attach setup before `agentStates.set()` lands. */
  const attachingAgents = new Set();
  /** @type {Map<string, { presetNames: Set<string>, globalNames: Set<string>, own: Set<string>, reliable: boolean, isPtc: boolean, toolMap: Map<string, object>, scopeNames?: Set<string>, scopeMeta?: Map<string, { description: string, hasDynamicDescription: boolean }>, scopeComplete?: boolean, source: string }>} */
  const warm = new Map();
  /** @type {Map<string, Promise<void>>} */
  const warming = new Map();

  function isDisposed() {
    return runtime.isDisposed();
  }

  /** Global (unscoped) tool names, or undefined when the registry is unavailable. */
  function globalNames() {
    if (!canScan) return undefined;
    try {
      return namesOf(definitionsIn(tools, undefined));
    } catch {
      return undefined;
    }
  }

  /**
   * Static text of one tool's guidance, resolved before any mask hides it.
   * @param {object} definition - tool definition carrying `name` and `guidance`.
   * @returns {{ section: string, text: string } | undefined}
   */
  function guidanceOf(definition) {
    const guidance = definition?.guidance;
    if (guidance === null || typeof guidance !== 'object') return undefined;
    const name = definition?.name;
    if (typeof name !== 'string' || name.length === 0) return undefined;
    const section = typeof guidance.section === 'string' && guidance.section.length > 0
      ? guidance.section
      : `tool:${name}`;
    let text;
    try {
      text = typeof guidance.text === 'string' ? guidance.text : guidance.text?.([name]);
    } catch {
      return undefined;
    }
    if (typeof text !== 'string' || text.trim().length === 0) return undefined;
    return { section, text };
  }

  /**
   * Remember the withdrawn guidance of every tool this Agent can currently see
   * before any new mask lands. Supports multiple tools sharing one `guidance.section`.
   */
  function captureGuidanceBeforeMask(state) {
    if (state.disposed) return;
    let viewDefs;
    try {
      viewDefs = definitionsIn(tools, state.agent);
    } catch {
      return;
    }
    state.guidanceSources ??= new Map();
    for (const definition of viewDefs ?? []) {
      const entry = guidanceOf(definition);
      if (entry === undefined) continue;
      let contributors = state.guidanceSources.get(entry.section);
      if (!(contributors instanceof Set)) {
        contributors = new Set(typeof contributors === 'string' ? [contributors] : []);
        state.guidanceSources.set(entry.section, contributors);
      }
      contributors.add(definition.name);
      if (!state.withdrawnSectionTexts.has(entry.section)) {
        state.withdrawnSectionTexts.set(entry.section, entry.text);
      }
    }
  }

  /** Extract pure-value metadata from a scope's tool definitions (never retaining live closures). */
  function extractScopeMeta(defs) {
    const meta = new Map();
    for (const def of defs ?? []) {
      if (typeof def?.name !== 'string') continue;
      const raw = unwrapOrigin(def);
      let description = '';
      try {
        if (typeof raw?.description === 'string') description = raw.description;
        else if (typeof def.description === 'string') description = def.description;
      } catch {
        description = '';
      }
      meta.set(def.name, {
        description,
        hasDynamicDescription: hasDynamicDescription(def),
      });
    }
    return meta;
  }

  /** Preset-scope tool names from the warm cache, registering a refresh when missing. */
  function warmOf(presetId) {
    const current = warm.get(presetId);
    if (current !== undefined) return current;
    void ensureWarm(presetId);
    return undefined;
  }

  function agentsOfPreset(presetId) {
    const out = [];
    for (const state of agentStates.values()) {
      if (state.preset === presetId) out.push(state);
    }
    return out;
  }

  /** Merge one Agent's live view into the preset cache. */
  function seedWarmFromAgent(presetId, agent) {
    let view;
    let viewDefs;
    try {
      viewDefs = definitionsIn(tools, agent);
      view = namesOf(viewDefs);
    } catch {
      return;
    }
    if (view.size === 0) return;
    const global = globalNames() ?? new Set();
    const shadowed = agentStates.get(agent?.id)?.shadowedNames;
    const unwrappedDefs = viewDefs.map(def => (shadowed?.has(def?.name) ? unwrapOrigin(def) : def));
    const toolMap = new Map();
    for (const row of describeTools(unwrappedDefs).tools) toolMap.set(row.name, row);
    const known = warm.get(presetId);
    const presetNames = new Set([...(known?.presetNames ?? []), ...view]);
    const collapsedPtcView = typeof tools?.visible !== 'function' && view.has(RESERVED_TOOL);
    const reliable = known?.reliable === true || !collapsedPtcView;
    const isPtc = known?.isPtc === true || isPtcRoot(tools, agent);
    warm.set(presetId, {
      presetNames,
      globalNames: global,
      own: new Set([...presetNames].filter(item => !global.has(item))),
      reliable,
      isPtc,
      toolMap: new Map([...toolMap, ...(known?.toolMap ?? [])]),
      scopeNames: known?.scopeNames,
      scopeMeta: known?.scopeMeta,
      scopeComplete: known?.scopeComplete,
      source: 'agent',
    });
  }

  /** Cache one preset's unscoped and preset-scope views (pure metadata only; never holds live lease closures). */
  function ensureWarm(presetId) {
    if (!canPresets || typeof agentPresets.acquireScope !== 'function') return Promise.resolve();
    const pending = warming.get(presetId);
    if (pending !== undefined) return pending;
    const task = (async () => {
      try {
        const lease = await agentPresets.acquireScope(presetId);
        try {
          let scoped;
          let scopeMeta;
          let scopeComplete = false;
          let scopedIsPtc = false;
          let toolMap = new Map();
          if (typeof tools?.visible === 'function' || typeof tools?.getAll === 'function') {
            try {
              const scopedDefs = definitionsIn(tools, lease.key);
              scoped = namesOf(scopedDefs);
              scopeMeta = extractScopeMeta(scopedDefs);
              for (const row of describeTools(scopedDefs).tools) toolMap.set(row.name, row);
              scopeComplete = true;
              scopedIsPtc = isPtcRoot(tools, lease.key);
            } catch {
              scoped = globalNames() ?? new Set();
            }
          }
          const global = globalNames() ?? new Set();
          const latest = warm.get(presetId);
          const scopedReliable = !(scoped !== undefined && typeof tools?.visible !== 'function' && scoped.has(RESERVED_TOOL));
          const liveAgentNames = new Set();
          const liveAgentToolMap = new Map();
          for (const state of agentsOfPreset(presetId)) {
            try {
              const defs = definitionsIn(tools, state.agent);
              const shadowed = state.shadowedNames;
              const unwrapped = defs.map(def => (shadowed?.has(def?.name) ? unwrapOrigin(def) : def));
              for (const row of describeTools(unwrapped).tools) {
                liveAgentNames.add(row.name);
                if (!liveAgentToolMap.has(row.name)) liveAgentToolMap.set(row.name, row);
              }
            } catch {
              // Disposed Agent contributes nothing.
            }
          }
          const authoritativeScope = scopeComplete === true && scopedReliable === true && scoped !== undefined;
          const presetNames = authoritativeScope
            ? new Set([...global, ...scoped, ...liveAgentNames])
            : new Set([...(latest?.presetNames ?? []), ...global, ...(scoped ?? [])]);
          const own = new Set([...presetNames].filter(item => !global.has(item)));
          const reliable = authoritativeScope || latest?.reliable === true || scopedReliable;
          const isPtc = latest?.isPtc === true || scopedIsPtc || agentsOfPreset(presetId).some(state => state.view === 'ptc');
          const mergedMap = authoritativeScope ? new Map() : new Map(latest?.toolMap ?? []);
          if (authoritativeScope) {
            for (const [name, row] of liveAgentToolMap) mergedMap.set(name, row);
            for (const [name, row] of toolMap) mergedMap.set(name, row);
            for (const [name, row] of latest?.toolMap ?? []) {
              if (presetNames.has(name) && !mergedMap.has(name)) mergedMap.set(name, row);
            }
          } else {
            for (const [name, row] of toolMap) mergedMap.set(name, row);
          }
          const scopeNames = authoritativeScope
            ? new Set(scoped)
            : new Set([...(latest?.scopeNames ?? []), ...(scoped ?? global)]);
          let nextScopeMeta;
          if (authoritativeScope) {
            nextScopeMeta = scopeMeta;
          } else {
            const mergedScopeMeta = new Map(latest?.scopeMeta ?? []);
            if (scopedReliable && scopeMeta !== undefined) {
              for (const [metaName, meta] of scopeMeta) mergedScopeMeta.set(metaName, meta);
            }
            nextScopeMeta = mergedScopeMeta.size > 0 ? mergedScopeMeta : latest?.scopeMeta;
          }
          warm.set(presetId, {
            presetNames,
            globalNames: global,
            own,
            reliable,
            isPtc,
            toolMap: mergedMap,
            scopeNames,
            scopeMeta: nextScopeMeta,
            scopeComplete: latest?.scopeComplete === true || scopeComplete,
            source: latest?.source === 'agent' ? 'agent' : 'scope',
          });
        } finally {
          await lease?.[Symbol.asyncDispose]?.();
        }
      } catch (error) {
        const latest = warm.get(presetId);
        const global = globalNames() ?? new Set();
        const toolMap = new Map();
        try {
          if (typeof tools?.visible === 'function' || typeof tools?.getAll === 'function') {
            for (const row of describeTools(definitionsIn(tools, undefined)).tools) toolMap.set(row.name, row);
          }
        } catch {
          // An unreadable global view leaves the map empty; the scan retries later.
        }
        const liveAgentNames = new Set();
        for (const state of agentsOfPreset(presetId)) {
          try {
            const defs = definitionsIn(tools, state.agent);
            const shadowed = state.shadowedNames;
            const unwrapped = defs.map(def => (shadowed?.has(def?.name) ? unwrapOrigin(def) : def));
            for (const row of describeTools(unwrapped).tools) {
              liveAgentNames.add(row.name);
              if (!toolMap.has(row.name)) toolMap.set(row.name, row);
            }
          } catch {
            // Disposed Agent contributes nothing.
          }
        }
        const presetNames = new Set([...global, ...liveAgentNames]);
        warm.set(presetId, {
          presetNames,
          globalNames: global,
          own: new Set([...presetNames].filter(item => !global.has(item))),
          reliable: true,
          isPtc: latest?.isPtc === true || isPtcRoot(tools, undefined) || agentsOfPreset(presetId).some(state => state.view === 'ptc'),
          toolMap,
          scopeNames: new Set(global),
          scopeMeta: latest?.scopeMeta,
          scopeComplete: false,
          source: latest?.source === 'agent' ? 'agent' : 'scope',
        });
        logger(`preset scope probe failed for ${presetId}: ${error?.message ?? error}`);
      } finally {
        warming.delete(presetId);
      }
    })();
    warming.set(presetId, task);
    return task;
  }

  /** Refresh every active preset cache, prune removed presets, then reapply masks. */
  async function refreshAllWarm() {
    if (isDisposed() || !canPresets) return;
    let presetIds = [];
    try {
      presetIds = (await agentPresets.list()).filter(preset => !preset.broken).map(preset => preset.id);
    } catch (error) {
      logger(`preset list failed: ${error?.message ?? error}`);
      return;
    }
    if (isDisposed()) return;
    await Promise.all(presetIds.map(id => ensureWarm(id)));
    if (isDisposed()) return;
    const validSet = new Set(presetIds);
    for (const id of [...warm.keys()]) {
      if (!validSet.has(id) && agentsOfPreset(id).length === 0) warm.delete(id);
    }
    for (const state of agentStates.values()) {
      try {
        applyAgent(state);
      } catch (error) {
        logger(`mask reapply after warm failed: ${error?.message ?? error}`);
      }
    }
  }

  /** Drop warm cache for a removed preset when no live Agents still reference it. */
  function pruneWarm(presetId) {
    if (agentsOfPreset(presetId).length === 0) warm.delete(presetId);
  }

  /** Every name a preset is known to provide: globals plus preset-scope names. */
  function knownNamesFor(presetId) {
    const names = new Set(globalNames() ?? []);
    const cached = warm.get(presetId);
    for (const name of cached?.scopeNames ?? []) names.add(name);
    for (const name of cached?.presetNames ?? []) names.add(name);
    for (const name of cached?.toolMap?.keys() ?? []) names.add(name);
    return names;
  }

  /** Resolve the original top-level description string for a tool name. */
  function originalDescriptionOf(name, presetId, scope) {
    const scopeDef = scope !== undefined ? definitionOf(tools, scope, name) : undefined;
    const def = scopeDef ?? definitionOf(tools, undefined, name);
    if (def !== undefined) {
      const raw = unwrapOrigin(def);
      try {
        if (typeof raw?.description === 'string') return raw.description;
        if (typeof def.description === 'string') return def.description;
      } catch {
        // Fall through to cached metadata.
      }
    }
    const metaDesc = presetId !== undefined ? warmOf(presetId)?.scopeMeta?.get(name)?.description : undefined;
    if (typeof metaDesc === 'string' && metaDesc.length > 0) return metaDesc;
    const cached = presetId !== undefined ? warmOf(presetId)?.toolMap?.get(name)?.description : undefined;
    if (typeof cached === 'string' && cached.length > 0) return cached;
    const scanCache = runtime.getScanCache();
    const scanned = scanCache?.descriptions !== undefined && Object.hasOwn(scanCache.descriptions, name)
      ? scanCache.descriptions[name]
      : undefined;
    return typeof scanned === 'string' ? scanned : '';
  }

  /** Whether a tool has a dynamic description getter across live scope, global scope, or warm metadata. */
  function isDynamicDescriptionTool(name, presetId, scope) {
    const scopeDef = scope !== undefined ? definitionOf(tools, scope, name) : undefined;
    if (scopeDef !== undefined && hasDynamicDescription(scopeDef)) return true;
    const globalDef = definitionOf(tools, undefined, name);
    if (globalDef !== undefined && hasDynamicDescription(globalDef)) return true;
    if (presetId !== undefined && warmOf(presetId)?.scopeMeta?.get(name)?.hasDynamicDescription === true) return true;
    return false;
  }

  /** Read `tg_load_tools` unlock history via capability probes. */
  async function readLoadedFromSession(session, presetId) {
    const expand = text => replayExpand(presetId, text);
    if (typeof session?.readonlyView === 'function') {
      try {
        const view = session.readonlyView();
        const eventCount = typeof view?.eventCount === 'number'
          ? view.eventCount
          : (typeof view?.length === 'number'
              ? view.length
              : (typeof view?.size === 'number'
                  ? view.size
                  : (typeof view?.seq === 'number' ? view.seq : undefined)));
        if (typeof view?.getState === 'function') {
          try {
            const entry = view.getState(LOADED_STATE_DEFINITION.key);
            if (entry !== null && entry !== undefined && entry.error === undefined) {
              const fold = entry.value;
              const materialized = materializeLoadedFold(fold, expand);
              const hasEvents = eventCount !== undefined
                ? eventCount > 0
                : materialized.loaded.size > 0
                  || fold?.pendingCalls?.size > 0
                  || (Array.isArray(fold?.unexpandedArgs) && fold.unexpandedArgs.length > 0);
              if (materialized.readable) return { readable: true, loaded: materialized.loaded, hasEvents, source: 'sessionData' };
            }
          } catch (error) {
            logger(`sessionData getState fallback: ${error?.message ?? error}`);
          }
        }
        if (typeof view?.evaluateState === 'function') {
          const fold = view.evaluateState(LOADED_STATE_DEFINITION);
          const materialized = materializeLoadedFold(fold, expand);
          const hasEvents = eventCount !== undefined
            ? eventCount > 0
            : materialized.loaded.size > 0
              || fold?.pendingCalls?.size > 0
              || (Array.isArray(fold?.unexpandedArgs) && fold.unexpandedArgs.length > 0);
          if (materialized.readable) return { readable: true, loaded: materialized.loaded, hasEvents, source: 'evaluateState' };
        }
      } catch {
        // Fall through to event readers.
      }
    }
    if (typeof session?.readEvents === 'function') {
      try {
        const value = await session.readEvents();
        if (Array.isArray(value)) {
          const replayed = replayLoads(value, expand);
          if (replayed.readable) return { readable: true, loaded: replayed.loaded, hasEvents: value.length > 0, source: 'readEvents' };
        }
      } catch {
        // Fall through to legacy readers.
      }
    }
    if (typeof session?.snapshotEvents === 'function') {
      try {
        const value = session.snapshotEvents();
        if (Array.isArray(value)) {
          const replayed = replayLoads(value, expand);
          if (replayed.readable) return { readable: true, loaded: replayed.loaded, hasEvents: value.length > 0, source: 'snapshotEvents' };
        }
      } catch {
        // Fall through to legacy readers.
      }
    }
    if (typeof session?.events === 'function') {
      try {
        const value = session.events();
        if (Array.isArray(value)) {
          const replayed = replayLoads(value, expand);
          if (replayed.readable) return { readable: true, loaded: replayed.loaded, hasEvents: value.length > 0, source: 'events' };
        }
      } catch {
        // Fall through to unreadable result.
      }
    }
    return { readable: false, loaded: new Set(), hasEvents: false, source: 'none' };
  }

  /** Expand one replayed loader call to the tool names that existed then. */
  function replayExpand(presetId, argumentsText) {
    let parsed;
    try {
      parsed = typeof argumentsText === 'string' ? JSON.parse(argumentsText) : argumentsText;
    } catch {
      return [];
    }
    const existing = knownNamesFor(presetId) ?? new Set();
    const clusters = buildClusters([...existing].filter(item => item !== LOADER_TOOL));
    const wanted = new Set();
    for (const value of Array.isArray(parsed?.names) ? parsed.names : []) {
      if (typeof value === 'string') wanted.add(value);
    }
    for (const clusterId of Array.isArray(parsed?.clusters) ? parsed.clusters : []) {
      const cluster = clusters.find(item => item.id === clusterId);
      for (const item of cluster?.tools ?? []) wanted.add(item);
    }
    return [...wanted].filter(item => existing.has(item));
  }

  /** Restore the loaded and pinned sets for one Agent. */
  async function restoreLoaded(state) {
    const policy = runtime.getPolicy();
    const session = state.agent?.session;
    const pp = presetPolicy(policy, state.preset);
    state.view = detectAgentView(tools, state.agent);

    let restoredByHeader = false;
    if (state.view !== 'ptc') {
      let declared;
      try {
        declared = session?.requestHeader?.()?.tools;
      } catch {
        declared = undefined;
      }
      if (Array.isArray(declared)) {
        for (const tool of declared) {
          if (typeof tool?.name !== 'string' || tool.name.length === 0) continue;
          if (tool.name === LOADER_TOOL) {
            state.loaderCommittedInSession = true;
            continue;
          }
          // Pin every non-loader tool already declared in the last request
          // header so policy edits (`deferred`, `disabled`, `preset-only`)
          // cannot trigger a `tool-removal` baseline reset on session resume.
          state.pinned.add(tool.name);
        }
        state.pinnedRestored = true;
        restoredByHeader = true;
        if (declared.length > 0) state.sessionCommitted = true;
      }
    }

    const replayed = await readLoadedFromSession(session, state.preset);
    if (state.disposed) return;
    if (replayed.readable) {
      for (const loadedName of replayed.loaded) {
        state.loaded.add(loadedName);
        state.pinned.delete(loadedName);
      }
      if (state.loaded.size > 0 || (replayed.hasEvents && state.view === 'ptc' && pp.mode === 'governance')) {
        state.loaderCommittedInSession = true;
      }
      if (replayed.hasEvents) state.sessionCommitted = true;
      state.eventSource = replayed.source;
      state.restored = restoredByHeader ? 'header+events' : 'events';
      return;
    }

    // Event log unreadable: still merge the persisted store fallback even when
    // `restoredByHeader` succeeded, because unlocks after the last header or
    // PTC sessions with `view === 'unknown'` live only in the fallback store.
    const sessionId = typeof session?.id === 'string' ? session.id : '';
    let restoredByStore = false;
    if (sessionId.length > 0) {
      const store = loadedStore.read();
      const stored = Object.hasOwn(store, sessionId) ? store[sessionId] : undefined;
      if (Array.isArray(stored)) {
        for (const loadedName of stored) {
          if (typeof loadedName === 'string') {
            state.loaded.add(loadedName);
            state.pinned.delete(loadedName);
          }
        }
        if (state.loaded.size > 0) {
          state.loaderCommittedInSession = true;
          state.sessionCommitted = true;
        }
        restoredByStore = true;
      }
    }
    if (restoredByHeader && restoredByStore) {
      state.eventSource = 'store';
      state.restored = 'header+store';
      return;
    }
    if (restoredByHeader) {
      state.eventSource = 'none';
      state.restored = 'header';
      return;
    }
    if (restoredByStore) {
      state.eventSource = 'store';
      state.restored = 'store';
      return;
    }
    state.eventSource = 'none';
    state.restored = 'none';
  }

  /** Resolve static preset capability rules using composition modules first, then preset id. */
  function capabilityForPreset(presetId, scope) {
    let modules;
    if (canPresets && typeof agentPresets?.inspectCompositions === 'function') {
      try {
        const raw = scope !== undefined
          ? agentPresets.inspectCompositions(scope)
          : agentPresets.inspectCompositions();
        modules = extractCompositionModules(raw, presetId);
      } catch {
        modules = undefined;
      }
    }
    return resolvePresetCapability(presetCapabilities, { presetId, modules });
  }

  /** Seed preset-declared self-managed tools onto an Agent state before first mask/slim. */
  function seedPresetCapability(state) {
    const cap = capabilityForPreset(state.preset, state.agent?.ctx);
    state.presetCapability = cap;
    state.presetManaged = new Set(cap.managedTools);
    for (const toolName of cap.managedTools) state.ownLayer.add(toolName);
    return cap;
  }

  /**
   * Detect Agent own-layer tools dynamically without comparing `execute`
   * function identities across disposed scope leases.
   */
  function detectDynamicOwnLayer(state, viewNames, existing, cached, { reset = true } = {}) {
    const nextOwn = reset ? new Set(state.presetManaged ?? []) : state.ownLayer;
    if (!reset) {
      for (const toolName of state.presetManaged ?? []) nextOwn.add(toolName);
    }
    let restrictableSet;
    if (typeof tools?.names === 'function') {
      try {
        const restrictable = tools.names(state.agent)?.restrictable;
        if (restrictable !== null && restrictable !== undefined && typeof restrictable[Symbol.iterator] === 'function') {
          restrictableSet = new Set(restrictable);
        }
      } catch {
        restrictableSet = undefined;
      }
    }
    const useScopeFallback = restrictableSet === undefined
      && cached?.reliable === true
      && cached.scopeComplete !== false
      && (cached.scopeNames?.size ?? 0) > 0;
    const providedByPreset = useScopeFallback ? new Set([...(existing ?? []), ...cached.scopeNames]) : undefined;

    for (const toolName of viewNames) {
      if (toolName === LOADER_TOOL || toolName === RESERVED_TOOL || state.shadowedNames.has(toolName)) continue;
      if (nextOwn.has(toolName)) continue;
      if (restrictableSet !== undefined) {
        if (!restrictableSet.has(toolName)) {
          nextOwn.add(toolName);
          continue;
        }
      } else if (providedByPreset !== undefined && !providedByPreset.has(toolName)) {
        nextOwn.add(toolName);
        continue;
      }
      const agentDef = definitionOf(tools, state.agent, toolName);
      const cachedMetaDesc = cached?.scopeMeta?.get(toolName)?.description;
      const globalDef = definitionOf(tools, undefined, toolName);
      const rawGlobal = globalDef !== undefined ? unwrapOrigin(globalDef) : undefined;
      const inheritedDesc = cachedMetaDesc !== undefined
        ? cachedMetaDesc
        : (typeof globalDef?.description === 'string'
            ? globalDef.description
            : (typeof rawGlobal?.description === 'string' ? rawGlobal.description : undefined));
      if (agentDef !== undefined && inheritedDesc !== undefined) {
        const rawAgent = unwrapOrigin(agentDef);
        let agentDesc = '';
        try {
          agentDesc = typeof agentDef?.description === 'string'
            ? agentDef.description
            : (typeof rawAgent?.description === 'string' ? rawAgent.description : '');
        } catch {
          agentDesc = '';
        }
        if (agentDesc !== inheritedDesc) {
          nextOwn.add(toolName);
        }
      }
    }
    if (reset) state.ownLayer = nextOwn;
  }

  /** Deferred tool names eligible for the on-demand catalog of one Agent. */
  function deferredForCatalogOf(state) {
    return (state.deferred ?? []).filter(
      toolName => !state.ownLayer.has(toolName)
        && !(state.presetManaged?.has(toolName) === true)
        && !state.pinned.has(toolName),
    );
  }

  /** Whether one Agent's active model route supports in-history system prompt updates. */
  async function resolveInHistorySystemPrompt(state, context) {
    try {
      const llm = service(state.agent?.ctx, 'llm') ?? service(ctx, 'llm');
      if (llm === undefined || typeof llm.resolveModelInfo !== 'function') return false;
      const selection = context?.modelSelection ?? state.agent?.model?.current?.();
      const provider = typeof selection?.provider === 'string' ? selection.provider : '';
      const model = typeof selection?.model === 'string' ? selection.model : '';
      if (provider.length === 0 || model.length === 0) {
        return state.inHistorySystemPrompt === true;
      }
      const key = `${provider}\0${model}`;
      if (state.inHistoryRouteKey === key && typeof state.inHistorySystemPrompt === 'boolean') {
        return state.inHistorySystemPrompt;
      }
      const info = await llm.resolveModelInfo(provider, model);
      const supported = info?.systemPromptUpdate === 'in-history';
      state.inHistoryRouteKey = key;
      state.inHistorySystemPrompt = supported;
      return supported;
    } catch {
      return false;
    }
  }

  /** Catalog text for one Agent; static with respect to the loaded set. */
  function catalogFor(state) {
    if (isDisposed() || state.disposed || state.initializing || state.mode !== 'governance' || state.skipped || state.deferred.length === 0) return '';
    const deferredForCatalog = deferredForCatalogOf(state);
    if (deferredForCatalog.length === 0) return '';
    const cached = warmOf(state.preset);
    const isPtc = state.view === 'ptc' || (state.view === 'unknown' && cached?.isPtc === true);
    const signature = `${isPtc ? 'ptc' : 'native'}\n${deferredForCatalog.join('\n')}`;
    if (state.catalog?.signature === signature) return state.catalog.text;
    const summaryState = runtime.getSummaryState();
    const scanCache = runtime.getScanCache();
    const overrides = state.summaries ?? summaryState.entries;
    const summaries = {};
    for (const toolName of deferredForCatalog) {
      const description = cached?.toolMap?.get(toolName)?.description;
      const row = scanCache?.descriptions !== undefined && Object.hasOwn(scanCache.descriptions, toolName)
        ? scanCache.descriptions[toolName]
        : undefined;
      const rawDesc = description ?? row ?? '';
      const summary = summaryFor(toolName, rawDesc, catalogSummaries, overrides);
      if (summary.length > 0) setOwn(summaries, toolName, summary);
    }
    const clusters = buildClusters(deferredForCatalog).map(cluster => ({
      id: cluster.id,
      name: cluster.name,
      catalogName: cluster.catalogName,
      catalogNameEn: cluster.catalogNameEn,
      hint: cluster.hint,
      hintEn: cluster.hintEn,
      tools: cluster.tools,
    }));
    const text = catalogText({
      clusters,
      summaries,
      clusterHints: state.clusterHints ?? summaryState.clusters,
      ptc: isPtc,
    });
    state.catalog = { signature, text };
    return text;
  }

  /**
   * Freeze the Agent's currently visible tools on the first real model step /
   * prompt assembly so subsequent policy edits cannot withdraw visible tools
   * mid-session (`tool-removal` baseline reset on `addition-only` routes).
   */
  function commitSessionVisibility(state) {
    if (isDisposed() || state.disposed || state.initializing || state.maskPending) return;
    if (state.disposeLoader !== undefined) {
      state.loaderCommittedInSession = true;
    }
    state.sessionCommitted = true;
    try {
      const liveVisible = namesOf(definitionsIn(tools, state.agent));
      for (const toolName of liveVisible) {
        if (toolName !== LOADER_TOOL && !state.loaded.has(toolName)) {
          state.pinned.add(toolName);
        }
      }
    } catch {
      // Unreadable live view leaves existing pins intact.
    }
  }

  function scheduleMaskRetry(state) {
    if (isDisposed() || state.disposed || state.retryUsed) return;
    state.retryUsed = true;
    state.retryTimer = setTimeout(() => {
      state.retryTimer = undefined;
      if (isDisposed() || state.disposed) return;
      applyAgent(state, true);
    }, 0);
    state.retryTimer.unref?.();
  }

  function applyAgent(state, force = false) {
    if (isDisposed() || state === undefined || state.disposed || state.initializing) return false;
    if (state.applying) {
      state.reapply = true;
      return true;
    }
    state.applying = true;
    let ok = true;
    try {
      let first = true;
      let passes = 0;
      do {
        state.reapply = false;
        passes += 1;
        ok = applyAgentOnce(state, first ? force : false);
        first = false;
      } while (state.reapply && !state.disposed && !isDisposed() && passes < 16);
      if (state.reapply && passes >= 16) {
        logger(`applyAgent hit re-entrancy cap for ${state.agent?.id} (preset=${state.preset}, sig=${state.signature})`);
      }
    } finally {
      state.applying = false;
    }
    return ok;
  }

  /** One mask pass; state is committed only after the new mask is installed. */
  function applyAgentOnce(state, force) {
    const policy = runtime.getPolicy();
    const pp = presetPolicy(policy, state.preset);
    const requestedMode = pp.mode;
    const capabilityOk = canRestrict && canScan;
    let mode = requestedMode;
    let warning = '';
    if (requestedMode !== 'passthrough' && !capabilityOk) {
      mode = 'passthrough';
      warning = '工具注册表或 restrict() 不可用，治理已降级为直通';
    } else if (requestedMode === 'preset-only' && !canPresets) {
      mode = 'passthrough';
      warning = '宿主未提供声明式预设，「仅自带工具」模式已降级为直通';
    }
    let skipped = false;
    let deny = new Set();
    let deferred = [];
    let disabled = [];
    let upstream = [];
    let upstreamHiddenList = [];
    let stale = [];
    let kept = [];
    let pending = false;

    const existing = globalNames();
    let liveTools = existing;
    captureGuidanceBeforeMask(state);
    try {
      if (mode !== 'passthrough' && existing === undefined) {
        // Fail closed when the global registry transiently throws: keeping
        // the previous mask avoids exposing deferred/disabled tools.
        pending = true;
        warning = '工具注册表读取失败，保留旧掩码';
      } else if (mode === 'governance') {
        if (!shouldGovernAgent(state.agent, pp.subagents)) {
          skipped = true;
        } else {
          const cached = warmOf(state.preset);
          if (cached === undefined) {
            pending = true;
            warning = '预设视图尚未就绪，保留旧掩码';
          } else {
            let viewNames = new Set();
            try {
              viewNames = namesOf(definitionsIn(tools, state.agent));
            } catch {
              viewNames = new Set();
            }
            for (const item of viewNames) state.everVisible.add(item);
            let scopeKnown;
            if (typeof tools?.names === 'function') {
              try {
                const known = tools.names(state.agent)?.known;
                scopeKnown = typeof known?.has === 'function' ? known : undefined;
              } catch {
                scopeKnown = undefined;
              }
            }
            const registered = new Set([...cached.presetNames, ...viewNames]);
            const alive = name => scopeKnown !== undefined
              ? (scopeKnown.has(name) || viewNames.has(name))
              : (existing?.has(name) === true
                || state.everVisible.has(name)
                || definitionOf(tools, state.agent, name) !== undefined);
            const known2 = new Set([...registered].filter(alive));
            detectDynamicOwnLayer(state, viewNames, existing, cached);
            const priorUpstream = new Set(state.upstreamHidden ?? state.upstream ?? []);
            const upstreamHidden = new Set();
            const canInferUpstream = cached.reliable === true
              && !(typeof tools?.visible !== 'function' && viewNames.has(RESERVED_TOOL))
              && [...viewNames].some(item => item !== RESERVED_TOOL);
            if (canInferUpstream) {
              for (const item of registered) {
                if (viewNames.has(item) || item === LOADER_TOOL) continue;
                if (scopeKnown !== undefined && !known2.has(item)) continue;
                if (state.deny.has(item) && !priorUpstream.has(item)) continue;
                upstreamHidden.add(item);
              }
            }
            upstreamHiddenList = [...upstreamHidden].sort();
            liveTools = known2.size > 0 ? known2 : existing;
            const sets = governanceSets({
              tools: pp.tools,
              existing: liveTools ?? new Set(),
              upstreamHidden,
              presetViewReliable: cached.reliable,
              loaded: state.loaded,
              pinned: state.pinned,
            });
            deny = sets.deny;
            deferred = sets.deferred;
            disabled = sets.disabled;
            upstream = sets.upstream;
            stale = sets.stale;
            for (const name of state.ownLayer) deny.delete(name);
            for (const name of [...deny]) {
              if (isConflictLoader(name)) deny.delete(name);
            }
            deferred = deferred.filter(name => !state.ownLayer.has(name) && !isConflictLoader(name));
            disabled = disabled.filter(name => !state.ownLayer.has(name) && !isConflictLoader(name));
          }
        }
      } else if (mode === 'preset-only') {
        const cached = warmOf(state.preset);
        if (cached === undefined) {
          pending = true;
          warning = '预设视图尚未就绪，保留旧掩码';
        } else if (cached.isPtc || !cached.reliable) {
          warning = '该预设使用 PTC 根：无法枚举预设自带绑定，「仅自带工具」模式已降级为不裁剪';
        } else {
          let viewNames = new Set();
          try {
            viewNames = namesOf(definitionsIn(tools, state.agent));
          } catch {
            viewNames = new Set();
          }
          detectDynamicOwnLayer(state, viewNames, existing, cached);
          const sets = presetOnlySets({
            globalNames: existing,
            presetOwn: cached.own,
            keep: pp.keep,
            keepPrefixes: pp.keepPrefixes,
            exempt: state.ownLayer,
          });
          deny = sets.deny;
          // D1: never hide tools already exposed in a committed session.
          if (state.sessionCommitted) {
            for (const pinnedName of state.pinned) deny.delete(pinnedName);
            for (const loadedName of state.loaded) deny.delete(loadedName);
          }
          kept = sets.kept;
        }
      }
    } catch (error) {
      warning = `mask computation failed: ${error?.message ?? error}`;
      pending = true;
    }

    if (pending) {
      state.maskPending = true;
      state.warning = warning;
      return false;
    }

    const staticDeny = mode === 'preset-only'
      ? deny
      : mode === 'governance'
        ? new Set([...disabled, ...deferred].filter(name => !state.pinned.has(name)))
        : new Set();
    const signature = `${mode}|${skipped ? 'skipped' : 'active'}|${[...deny].sort().join(',')}`;
    if (!force && signature === state.signature) {
      state.mode = mode;
      state.skipped = skipped;
      state.deferred = deferred;
      state.disabled = disabled;
      state.upstream = upstream;
      state.upstreamHidden = upstreamHiddenList;
      state.stale = stale;
      state.kept = kept;
      state.warning = warning;
      state.staticDeny = staticDeny;
      state.hiddenSections = hiddenStaticSections(staticDeny, state.guidanceSources, liveTools);
      state.deny = deny;
      if (mode !== 'governance' || skipped || deferredForCatalogOf(state).length === 0) {
        state.catalogMissingWarning = '';
      }
      state.retryUsed = false;
      if (state.retryTimer !== undefined) {
        clearTimeout(state.retryTimer);
        state.retryTimer = undefined;
      }
      syncAgentSurfaces(state);
      return true;
    }

    let nextDispose;
    if (deny.size > 0) {
      const restrictFn = state.agent?.ctx?.tools?.restrict;
      if (typeof restrictFn !== 'function') {
        state.warning = 'agent tools.restrict() 不可用，保留旧掩码';
        logger(state.warning);
        scheduleMaskRetry(state);
        return false;
      }
      try {
        nextDispose = restrictFn.call(state.agent.ctx.tools, { deny: [...deny].sort() });
      } catch (error) {
        state.warning = `restrict failed: ${error?.message ?? error}`;
        logger(state.warning);
        scheduleMaskRetry(state);
        return false;
      }
      if (isDisposed() || state.disposed) {
        try { nextDispose?.(); } catch {}
        disposeAgentState(state);
        return false;
      }
    }

    state.mode = mode;
    state.skipped = skipped;
    state.deferred = deferred;
    state.disabled = disabled;
    state.upstream = upstream;
    state.upstreamHidden = upstreamHiddenList;
    state.stale = stale;
    state.kept = kept;
    state.warning = warning;
    state.staticDeny = staticDeny;
    state.hiddenSections = hiddenStaticSections(staticDeny, state.guidanceSources, liveTools);
    state.signature = signature;
    state.deny = deny;
    if (mode !== 'governance' || skipped || deferredForCatalogOf(state).length === 0) {
      state.catalogMissingWarning = '';
    }
    state.retryUsed = false;
    if (state.retryTimer !== undefined) {
      clearTimeout(state.retryTimer);
      state.retryTimer = undefined;
    }

    const previous = state.disposeMask;
    state.disposeMask = nextDispose;
    if (previous !== undefined) {
      try {
        previous();
      } catch (error) {
        logger(`mask disposal failed: ${error?.message ?? error}`);
      }
    }
    if (isDisposed() || state.disposed) {
      disposeAgentState(state);
      return false;
    }
    syncAgentSurfaces(state);
    if (isDisposed() || state.disposed) {
      disposeAgentState(state);
      return false;
    }
    return true;
  }

  /** Cancel pending slim schedule timer and step/start listener for one Agent. */
  function clearSlimSchedule(state) {
    if (state.slimTimer !== undefined) {
      clearTimeout(state.slimTimer);
      state.slimTimer = undefined;
    }
    state.slimWaitStartedAt = undefined;
    if (state.disposeStepStart !== undefined) {
      try { state.disposeStepStart(); } catch {}
      state.disposeStepStart = undefined;
    }
  }

  function flushSlimShadows(state) {
    clearSlimSchedule(state);
    if (isDisposed() || state?.initializing) return;
    applySlimShadowsOnce(state);
  }

  function hasPendingSlimCandidates(state) {
    if (state.mode !== 'governance' || state.skipped) return false;
    if (state.presetCapability?.denySlimAll === true) return false;
    const pp = presetPolicy(runtime.getPolicy(), state.preset);
    for (const [toolName, toolState] of Object.entries(pp.tools ?? {})) {
      if (toolState !== 'slim') continue;
      if (toolName === RESERVED_TOOL || toolName === LOADER_TOOL || isConflictLoader(toolName)) continue;
      if (state.ownLayer.has(toolName) || state.presetManaged?.has(toolName) === true) continue;
      return true;
    }
    return false;
  }

  function scheduleSlimShadows(state) {
    if (isDisposed() || state === undefined || state.slimApplied || state.disposed || state.initializing) return;
    if (state.signature === '') return;
    if (!hasPendingSlimCandidates(state)) {
      clearSlimSchedule(state);
      state.slimApplied = true;
      return;
    }
    if (state.disposeStepStart === undefined && typeof state.agent?.ctx?.on === 'function') {
      try {
        const off = state.agent.ctx.on('step/start', payload => {
          if (isDisposed() || state.disposed) return;
          const targetId = payload?.agent?.id ?? payload?.id;
          if (targetId !== undefined && targetId !== state.agent.id) return;
          flushSlimShadows(state);
        });
        if (typeof off === 'function') state.disposeStepStart = off;
      } catch {
        // Older hosts without step/start still use quiet-window timer and assemble hook.
      }
    }
    const now = Date.now();
    if (state.slimWaitStartedAt === undefined) state.slimWaitStartedAt = now;
    const elapsed = now - state.slimWaitStartedAt;
    const remainingMax = Math.max(0, SLIM_MAX_WAIT_MS - elapsed);
    const delay = Math.min(SLIM_QUIET_WINDOW_MS, remainingMax);
    if (state.slimTimer !== undefined) clearTimeout(state.slimTimer);
    state.slimTimer = setTimeout(() => {
      if (isDisposed() || state.disposed) return;
      flushSlimShadows(state);
    }, delay);
    state.slimTimer.unref?.();
  }

  /**
   * Install Agent-scoped shadow copies for `slim` resident tools once per
   * attachment, deriving exclusively from the live Agent or global definition
   * (never from a disposed preset warm-up lease).
   */
  function applySlimShadowsOnce(state) {
    if (isDisposed() || state.slimApplied || state.disposed || state.initializing) return;
    if (state.signature === '') return;
    clearSlimSchedule(state);
    state.slimApplied = true;
    if (state.mode !== 'governance' || state.skipped) return;
    if (state.presetCapability?.denySlimAll === true) return;
    const agentTools = state.agent?.ctx?.tools;
    if (agentTools === undefined || typeof agentTools.register !== 'function') return;
    const cached = warmOf(state.preset);
    let viewNames = new Set();
    try {
      viewNames = namesOf(definitionsIn(tools, state.agent));
    } catch {
      viewNames = new Set();
    }
    detectDynamicOwnLayer(state, viewNames, globalNames(), cached, { reset: false });
    const pp = presetPolicy(runtime.getPolicy(), state.preset);
    const slimState = runtime.getSlimState();
    const upstreamSet = new Set([...(state.upstreamHidden ?? []), ...(state.upstream ?? [])]);
    for (const [name, toolState] of Object.entries(pp.tools ?? {})) {
      if (isDisposed() || state.disposed) break;
      if (toolState !== 'slim') continue;
      if (name === RESERVED_TOOL || name === LOADER_TOOL || isConflictLoader(name)) continue;
      if (state.ownLayer.has(name) || state.presetManaged?.has(name) === true || upstreamSet.has(name)) continue;
      // Prefer the live Agent scope definition so preset-scoped tools execute
      // against this Agent's live services rather than a disposed warm lease.
      const def = definitionOf(tools, state.agent, name) ?? definitionOf(tools, undefined, name);
      if (def === undefined) continue;
      if (hasDynamicDescription(def)) continue;
      const raw = unwrapOrigin(def);
      const origDesc = typeof raw?.description === 'string'
        ? raw.description
        : (typeof def.description === 'string' ? def.description : '');
      const entry = Object.hasOwn(slimState.entries, name) ? slimState.entries[name] : undefined;
      const status = slimEntryStatus(entry, hashSourceDescription(origDesc), slimState.maxLength);
      if (status !== 'ready') {
        const msg = status === 'stale'
          ? `精简常驻工具 "${name}" 原文已变更或超出上限，已安全回退为原始完整描述`
          : `精简常驻工具 "${name}" 缺少精简文案，已安全回退为原始完整描述`;
        state.slimStaleWarnings.push(msg);
        continue;
      }
      try {
        const copy = copySlimDefinition(def, entry.description);
        state.shadowedNames.add(name);
        const off = agentTools.register(copy);
        if (isDisposed() || state.disposed) {
          state.shadowedNames.delete(name);
          try { if (typeof off === 'function') off(); } catch {}
          clearSlimShadows(state);
          break;
        }
        if (typeof off === 'function') state.shadowDisposers.push(off);
      } catch (error) {
        state.shadowedNames.delete(name);
        logger(`slim shadow registration failed for "${name}": ${error?.message ?? error}`);
      }
    }
  }

  function clearSlimShadows(state) {
    clearSlimSchedule(state);
    const disposers = state.shadowDisposers ?? [];
    state.shadowDisposers = [];
    for (const dispose of disposers) {
      try { dispose?.(); } catch {}
    }
    state.shadowedNames?.clear?.();
    state.slimApplied = false;
    state.slimStaleWarnings = [];
  }

  /** Create the per-Agent state, prompt section, and mask. */
  async function attachAgent(created) {
    if (isDisposed()) return;
    const agent = created?.agent;
    if (agent === undefined || agentStates.has(agent.id) || attachingAgents.has(agent.id)) return;
    let state;
    attachingAgents.add(agent.id);
    try {
      runtime.refreshPolicyIfNeeded();
      if (isDisposed() || agentStates.has(agent.id)) return;
      let presetId = 'standard';
      try {
        presetId = agentPresets?.composedPreset?.(agent.ctx) ?? 'standard';
      } catch {
        presetId = 'standard';
      }
      const summaryState = runtime.getSummaryState();
      state = {
        agent,
        preset: presetId,
        mode: 'passthrough',
        skipped: false,
        loaded: new Set(),
        pinned: new Set(),
        deny: new Set(),
        everVisible: new Set(),
        staticDeny: new Set(),
        deferred: [],
        disabled: [],
        upstream: [],
        upstreamHidden: [],
        stale: [],
        kept: [],
        signature: '',
        applying: false,
        reapply: false,
        retryUsed: false,
        retryTimer: undefined,
        catalog: undefined,
        summaries: { ...summaryState.entries },
        clusterHints: { ...summaryState.clusters },
        withdrawnSectionTexts: new Map(),
        guidanceSources: new Map(),
        ownLayer: new Set(),
        presetManaged: new Set(),
        presetCapability: undefined,
        shadowedNames: new Set(),
        shadowDisposers: [],
        slimApplied: false,
        slimTimer: undefined,
        slimWaitStartedAt: undefined,
        disposeStepStart: undefined,
        slimStaleWarnings: [],
        catalogMissingWarning: '',
        deliveredSections: new Set(),
        releasedSections: new Set(),
        inHistoryRouteKey: undefined,
        inHistorySystemPrompt: undefined,
        restored: 'none',
        eventSource: 'none',
        pinnedRestored: false,
        view: 'unknown',
        warning: '',
        disposeMask: undefined,
        disposeLoader: undefined,
        loaderPtc: undefined,
        loaderCommittedInSession: false,
        sessionCommitted: false,
        maskPending: false,
        disposeLoaderStep: undefined,
        disposeSection: undefined,
        disposeAssemble: undefined,
        hiddenSections: new Set(),
        initializing: true,
        disposed: false,
      };
      agentStates.set(agent.id, state);
      seedPresetCapability(state);
      seedWarmFromAgent(presetId, agent);
    } finally {
      attachingAgents.delete(agent.id);
    }

    // Re-warm and re-restore if `onPresetSelected` switched `state.preset`
    // while `attachAgent` was suspended across `ensureWarm` / `restoreLoaded`.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const targetPreset = state.preset;
      if (canPresets) await ensureWarm(targetPreset).catch(() => {});
      if (isDisposed() || state.disposed) return;
      try {
        await restoreLoaded(state);
      } catch (error) {
        logger(`loaded-set restore failed: ${error?.message ?? error}`);
      }
      if (isDisposed() || state.disposed) return;
      if (state.preset === targetPreset) break;
      state.pinned.clear();
      state.loaded.clear();
      state.pinnedRestored = false;
      state.loaderCommittedInSession = false;
      state.sessionCommitted = false;
    }

    const agentCtx = agent.ctx;
    try {
      const prompt = service(agentCtx, 'systemPrompt') ?? promptService;
      if (prompt !== undefined && typeof prompt.section === 'function') {
        state.disposeSection = prompt.section({
          name: 'tool-governance:catalog',
          order: 4900,
          interpolate: false,
          retirement: catalogRetirementText(),
          text: context => {
            if (isDisposed() || state.disposed) return '';
            if (context?.agent !== undefined && context.agent.id !== agent.id) return '';
            return catalogFor(state);
          },
        });
      }
    } catch (error) {
      logger(`catalog section registration failed: ${error?.message ?? error}`);
    }

    try {
      const offStep = agentCtx?.on?.('step/start', payload => {
        if (isDisposed() || state.disposed) return;
        const targetId = payload?.agent?.id ?? payload?.id;
        if (targetId !== undefined && targetId !== agent.id) return;
        commitSessionVisibility(state);
      });
      if (typeof offStep === 'function') state.disposeLoaderStep = offStep;
    } catch {
      // Hosts without step/start still mark commitment on system-prompt/assemble.
    }

    try {
      const off = agentCtx.on?.('system-prompt/assemble', async (assembly, _context, next) => {
        if (isDisposed() || state.disposed) return next();
        const targetId = _context?.agent?.id ?? assembly?.agent?.id;
        if (targetId !== undefined && targetId !== agent.id) return next();
        if (!isDisposed() && !state.disposed && !state.slimApplied) flushSlimShadows(state);
        if (!isDisposed() && !state.disposed) commitSessionVisibility(state);
        const useInHistory = !isDisposed() && !state.disposed && await resolveInHistorySystemPrompt(state, _context);
        if (useInHistory && state.loaded.size > 0 && state.hiddenSections?.size > 0) {
          for (const section of sectionsForTools(state.loaded)) {
            if (state.hiddenSections.has(section) && !state.deliveredSections.has(section)) state.releasedSections.add(section);
          }
          for (const [section, sources] of state.guidanceSources ?? []) {
            const matched = sources instanceof Set
              ? [...sources].some(src => state.loaded.has(src))
              : state.loaded.has(sources);
            if (matched && state.hiddenSections.has(section) && !state.deliveredSections.has(section)) {
              state.releasedSections.add(section);
            }
          }
        }
        const result = await next();
        try {
          if (isDisposed() || state.disposed) return result;
          let finalResult = result;
          const hidden = state.hiddenSections;
          if (hidden !== undefined && hidden.size > 0 && Array.isArray(result?.sections)) {
            let changed = false;
            const sections = result.sections.map(section => {
              if (!hidden.has(section.name) || state.releasedSections.has(section.name) || section.text === '') return section;
              if (typeof section.text === 'string' && section.text.trim().length > 0) {
                state.withdrawnSectionTexts.set(section.name, section.text);
              }
              changed = true;
              return { ...section, text: '' };
            });
            if (changed) finalResult = { ...result, sections };
          }
          if (state.mode === 'governance' && !state.skipped && catalogFor(state).length > 0) {
            const sectionsToCheck = Array.isArray(finalResult?.sections)
              ? finalResult.sections
              : (Array.isArray(assembly?.sections) ? assembly.sections : undefined);
            if (sectionsToCheck !== undefined) {
              const catalogSection = sectionsToCheck.find(section => section?.name === 'tool-governance:catalog');
              const reachable = typeof catalogSection?.text === 'string' && catalogSection.text.trim().length > 0;
              state.catalogMissingWarning = reachable
                ? ''
                : '该预设会过滤系统提示段，按需目录不可达，建议直通';
            }
          } else {
            state.catalogMissingWarning = '';
          }
          return finalResult;
        } catch (error) {
          logger(`system-prompt/assemble post-processing failed: ${error?.message ?? error}`);
          return result;
        }
      });
      if (typeof off === 'function') state.disposeAssemble = off;
    } catch (error) {
      logger(`assemble listener registration failed: ${error?.message ?? error}`);
    }

    if (isDisposed() || state.disposed) {
      disposeAgentState(state);
      agentStates.delete(agent.id);
      return;
    }
    state.initializing = false;
    applyAgent(state, true);
    scheduleSlimShadows(state);
    if (warmOf(state.preset) === undefined) {
      void ensureWarm(state.preset)
        .then(() => {
          if (isDisposed() || state.disposed) return;
          applyAgent(state);
          scheduleSlimShadows(state);
        })
        .catch(error => logger(`late preset warm failed: ${error?.message ?? error}`));
    }
  }

  /** Idempotently release every surface registered for one Agent state. */
  function disposeAgentState(state) {
    if (state === undefined) return;
    state.disposed = true;
    state.initializing = false;
    if (state.retryTimer !== undefined) {
      clearTimeout(state.retryTimer);
      state.retryTimer = undefined;
    }
    clearSlimShadows(state);
    const disposers = [
      state.disposeMask,
      state.disposeLoader,
      state.disposeLoaderStep,
      state.disposeSection,
      state.disposeAssemble,
    ];
    state.disposeMask = undefined;
    state.disposeLoader = undefined;
    state.disposeLoaderStep = undefined;
    state.disposeSection = undefined;
    state.disposeAssemble = undefined;
    for (const dispose of disposers) {
      try { dispose?.(); } catch {}
    }
  }

  function detachAgent(disposed) {
    const agent = disposed?.agent;
    const state = agent === undefined ? undefined : agentStates.get(agent.id);
    if (state === undefined) return;
    disposeAgentState(state);
    agentStates.delete(agent.id);
  }

  function disposeAllAgents() {
    while (agentStates.size > 0) {
      for (const [id, state] of [...agentStates.entries()]) {
        detachAgent({ agent: state.agent });
        agentStates.delete(id);
      }
    }
    attachingAgents.clear();
  }

  /** Reattach Agents whose preset changed after creation. */
  function onPresetSelected(sessionId, presetId) {
    if (isDisposed()) return;
    if (typeof sessionId !== 'string' || sessionId.length === 0) return;
    if (typeof presetId !== 'string' || presetId.length === 0) return;
    try {
      const list = agents?.list?.() ?? [];
      const agent = list.find(item => typeof item?.session?.id === 'string' && item.session.id === sessionId);
      if (agent === undefined) return;
      const state = agentStates.get(agent.id);
      if (state === undefined || state.disposed) return;
      if (state.preset !== presetId) {
        clearSlimShadows(state);
        state.ownLayer.clear();
        state.presetManaged.clear();
        state.catalogMissingWarning = '';
        state.everVisible.clear();
        state.catalog = undefined;
        state.pinned.clear();
        state.sessionCommitted = false;
        state.loaderCommittedInSession = false;
        state.withdrawnSectionTexts.clear();
        state.guidanceSources.clear();
        state.deliveredSections.clear();
        state.releasedSections.clear();
        state.inHistoryRouteKey = undefined;
        state.inHistorySystemPrompt = undefined;
        state.view = detectAgentView(tools, agent);
        if (!canPresets && warm.get(presetId) === undefined) {
          seedWarmFromAgent(presetId, agent);
        }
      }
      state.preset = presetId;
      state.signature = '';
      seedPresetCapability(state);
      if (state.initializing) return;
      const needsWarm = canPresets && warm.get(presetId) === undefined;
      applyAgent(state, true);
      scheduleSlimShadows(state);
      if (needsWarm) {
        void ensureWarm(presetId)
          .then(() => {
            if (isDisposed() || state.disposed) return;
            applyAgent(state, true);
            scheduleSlimShadows(state);
          })
          .catch(error => logger(`preset warm failed: ${error?.message ?? error}`));
      }
    } catch (error) {
      logger(`preset reselection failed: ${error?.message ?? error}`);
    }
  }

  /** Registered tools changed: refresh views, masks, and late agents. */
  function onToolsChange() {
    if (isDisposed()) return;
    try {
      for (const agent of agents?.list?.() ?? []) {
        if (isDisposed()) return;
        if (agent?.id !== undefined && !agentStates.has(agent.id) && !attachingAgents.has(agent.id)) {
          attachAgent({ agent }).catch(error => logger(`agent adoption failed: ${error?.message ?? error}`));
        }
      }
      for (const state of agentStates.values()) {
        if (isDisposed()) return;
        if (state.disposed || state.initializing) continue;
        if (state.applying) {
          state.reapply = true;
          continue;
        }
        seedWarmFromAgent(state.preset, state.agent);
        applyAgent(state);
        if (!state.slimApplied && !state.disposed && state.signature !== '') {
          scheduleSlimShadows(state);
        }
      }
    } catch (error) {
      logger(`tools/change recompute failed: ${error?.message ?? error}`);
    }
    if (isDisposed()) return;
    const missing = new Set([...agentStates.values()].filter(state => !state.disposed).map(state => state.preset).filter(id => !warm.has(id)));
    if (missing.size > 0) {
      for (const id of missing) {
        ensureWarm(id).catch(error => logger(`preset warm failed: ${error?.message ?? error}`));
      }
    } else if (warm.size === 0 && runtime.getPolicyState().exists === true) {
      void refreshAllWarm().catch(error => logger(`warm refresh failed: ${error?.message ?? error}`));
    }
  }

  function loaderWanted() {
    const policy = runtime.getPolicy();
    return Object.values(policy.presets ?? {}).some(preset => preset?.mode === 'governance');
  }

  function readLiveVisible(state) {
    const hasVisibleApi = typeof tools?.visible === 'function';
    const hasGetAllApi = typeof tools?.getAll === 'function';
    const cached = warmOf(state.preset);
    const isPtc = state.view === 'ptc' || (state.view === 'unknown' && cached?.isPtc === true);
    try {
      const visible = namesOf(definitionsIn(tools, state.agent));
      const ptcOnlyView = !hasVisibleApi && visible.has(RESERVED_TOOL);
      const verifiable = hasVisibleApi || (!isPtc && !ptcOnlyView && hasGetAllApi);
      return { verifiable, visible };
    } catch {
      return { verifiable: false, visible: new Set() };
    }
  }

  function buildLoader({ ptc = false } = {}) {
    return createLoaderTool({
      ptc,
      agentState: agent => (isDisposed() ? undefined : agentStates.get(agent.id)),
      applyAgent: state => applyAgent(state),
      environment: state => {
        const global = globalNames() ?? new Set();
        const cached = warmOf(state.preset);
        const base = cached?.reliable === true ? cached.presetNames : global;
        const liveView = readLiveVisible(state);
        const visible = liveView.visible;
        const loadable = new Set(
          state.deferred.filter(
            item => !state.ownLayer.has(item)
              && !(state.presetManaged?.has(item) === true)
              && !isConflictLoader(item)
              && !state.pinned.has(item),
          ),
        );
        const unavailable = new Set();
        if (liveView.verifiable) {
          for (const name of state.loaded) {
            if (!visible.has(name)) unavailable.add(name);
          }
        }
        const existing = new Set([...base, ...visible, ...loadable].filter(name =>
          visible.has(name) || loadable.has(name) || (state.loaded.has(name) && !unavailable.has(name)),
        ));
        return {
          existing,
          loadable,
          disabled: new Set(state.disabled),
          unavailable,
          clusters: buildClusters([...loadable].filter(item => item !== LOADER_TOOL && item !== RESERVED_TOOL)),
        };
      },
      verifyVisible: (state, targets) => {
        if (isDisposed() || state.disposed) return targets;
        const liveView = readLiveVisible(state);
        if (!liveView.verifiable) return [];
        return targets.filter(name => !liveView.visible.has(name));
      },
      record: state => {
        if (isDisposed() || isSubagent(state.agent)) return;
        const sessionId = typeof state.agent?.session?.id === 'string' ? state.agent.session.id : '';
        if (sessionId.length === 0) return;
        loadedStore.write(sessionId, state.loaded);
      },
      collectGuidance: async (state, targets) => {
        const out = [];
        const wanted = sectionsForTools(targets);
        const targetSet = new Set(targets);
        for (const [section, sources] of state.guidanceSources ?? []) {
          const matched = sources instanceof Set
            ? [...sources].some(src => targetSet.has(src))
            : targetSet.has(sources);
          if (matched && !wanted.includes(section)) wanted.push(section);
        }
        const useInHistory = await resolveInHistorySystemPrompt(state);
        for (const section of wanted) {
          if (!state.hiddenSections?.has(section)) continue;
          if (state.deliveredSections.has(section) || state.releasedSections.has(section)) continue;
          if (useInHistory) {
            state.releasedSections.add(section);
            continue;
          }
          const text = state.withdrawnSectionTexts.get(section);
          if (typeof text !== 'string' || text.trim().length === 0) continue;
          state.deliveredSections.add(section);
          out.push({ section, text });
        }
        return out;
      },
    });
  }

  function syncAgentSurfaces(state) {
    state.maskPending = false;
    syncAgentLoader(state);
  }

  /** Keep one Agent's loader registration in step with its governed mode without breaking committed sessions. */
  function syncAgentLoader(state) {
    if (isDisposed() || !canRegister || state.syncingLoader || state.disposed || state.initializing) return;
    const agentTools = state.agent?.ctx?.tools;
    if (agentTools === undefined || typeof agentTools.register !== 'function') return;
    // D1 / AGENTS.md invariant: once `tg_load_tools` has been committed into a
    // running session, never unregister or re-register it due to a policy edit
    // (its `execute()` already refuses calls safely if mode leaves governance).
    if (state.loaderCommittedInSession === true && state.disposeLoader !== undefined) return;
    const hasDeferred = deferredForCatalogOf(state).length > 0;
    const needed = loaderWanted()
      && state.mode === 'governance'
      && state.skipped !== true
      && (hasDeferred || state.loaderCommittedInSession === true);
    state.syncingLoader = true;
    try {
      const isPtc = state.view === 'ptc' || (state.view === 'unknown' && warmOf(state.preset)?.isPtc === true);
      if (needed && (state.disposeLoader === undefined || state.loaderPtc !== isPtc)) {
        const prevDispose = state.disposeLoader;
        state.disposeLoader = undefined;
        if (prevDispose !== undefined) prevDispose();
        if (isDisposed() || state.disposed) return;
        state.loaderPtc = isPtc;
        const off = agentTools.register(buildLoader({ ptc: isPtc }));
        if (isDisposed() || state.disposed) {
          state.loaderPtc = undefined;
          if (typeof off === 'function') off();
          return;
        }
        state.disposeLoader = typeof off === 'function' ? off : () => {};
      } else if (!needed && state.disposeLoader !== undefined) {
        const prevDispose = state.disposeLoader;
        state.disposeLoader = undefined;
        state.loaderPtc = undefined;
        state.loaderCommittedInSession = false;
        prevDispose();
      }
    } catch (error) {
      if (state.disposeLoader === undefined) {
        state.loaderPtc = undefined;
      }
      logger(`loader registration failed: ${error?.message ?? error}`);
    } finally {
      state.syncingLoader = false;
    }
  }

  return {
    agentStates,
    warm,
    globalNames,
    warmOf,
    ensureWarm,
    refreshAllWarm,
    pruneWarm,
    knownNamesFor,
    agentsOfPreset,
    originalDescriptionOf,
    isDynamicDescriptionTool,
    capabilityForPreset,
    catalogFor,
    applyAgent,
    syncAgentLoader,
    attachAgent,
    detachAgent,
    disposeAllAgents,
    onPresetSelected,
    onToolsChange,
  };
}
