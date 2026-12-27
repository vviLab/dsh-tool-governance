/**
 * dsh-tool-governance: per-preset tool governance for DeepSeek Harness.
 *
 * Modes: `passthrough` (zero intervention), `governance` (resident / deferred /
 * disabled with a static catalog plus `tg_load_tools`), and `preset-only`
 * (keep only the preset's own tools and an explicit allow-list).
 * @module tool-governance
 */
import { randomBytes } from 'node:crypto';
import { closeSync, copyFileSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  LOADER_TOOL,
  MODES,
  RESERVED_TOOL,
  emptyPolicy,
  normalizePolicy,
  policyPath,
  presetPolicy,
  readPolicy,
  setOwn,
  validatePresetBody,
  withPreset,
  writePolicy,
} from './core/config.js';
import { buildClusters, clusterHintOf, clusterIdOf } from './core/clusters.js';
import { createDraftAuxRoute } from './core/aux-model.js';
import {
  DEFAULT_DRAFT_LANGUAGE,
  draftLanguageList,
  draftPath,
  isDraftLanguage,
  normalizeRoute,
  readDraftRoute,
  writeDraftRoute,
} from './core/draft.js';
import {
  CLUSTER_HINT_MAX_LENGTH,
  DEFAULT_LENGTH_TIER,
  LENGTH_TIERS,
  SUMMARY_MAX_LENGTH,
  codePointLength,
  truncateCodePoints,
  isLengthTier,
  isValidClusterId,
  isValidToolName,
  lengthTierList,
  normalizeSummary,
  readSummaries,
  summaryDraftPrompt,
  summariesPath,
  writeSummaries,
} from './core/summaries.js';
import {
  DEFAULT_SLIM_MAX_LENGTH,
  MAX_SLIM_MAX_LENGTH,
  MIN_SLIM_MAX_LENGTH,
  SLIM_DRAFT_BATCH,
  SLIM_RECOMMEND_MIN_DESC,
  hashSourceDescription,
  normalizeDescription,
  readSlimDescriptions,
  resolveSlimMaxLength,
  slimDraftPrompt,
  slimEntryStatus,
  slimPath,
  slimShrinkPrompt,
  validateSlimDescription,
  writeSlimDescriptions,
} from './core/slim.js';
import { CONFLICT_LOADERS, catalogRetirementText, catalogText, governanceSets, hiddenStaticSections, isConflictLoader, isSubagent, presetOnlySets, sectionsForTools, shouldGovernAgent, summaryFor } from './core/policy.js';
import { extractCompositionModules, loadPresetCapabilities, resolvePresetCapability } from './core/preset-capabilities.js';
import { clustersWithFrequency, describeTools, estimateTokens, sessionCount } from './core/scan.js';
import { LOADED_STATE_DEFINITION, materializeLoadedFold, replayLoads, scanHistory } from './core/sessions.js';
import { createLoaderTool } from './core/loader-tool.js';
import { collectPluginToolMap, resolveToolSource } from './core/tool-sources.js';

/** Cordis plugin name. */
export const name = 'tool-governance';

/** Required services; every use below is still capability-probed. */
export const inject = ['tools', 'agentPresets', 'agents'];

const ROUTE_PATH = '/api/plugins/tool-governance';

/**
 * Shipped catalog summaries (`src/data/summaries.json`). A missing or broken
 * file degrades to the deterministic rule instead of failing the catalog.
 * @returns {Array<{ name: string, prefix: string, summary: string }>} entries.
 */
function loadCatalogSummaries() {
  try {
    const file = new URL('./data/summaries.json', import.meta.url);
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed?.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

/** Curated summaries, resolved once per process. */
const CATALOG_SUMMARIES = loadCatalogSummaries();
/** Preset compatibility capability table, resolved once per process. */
const PRESET_CAPABILITIES = loadPresetCapabilities();
const SLIM_QUIET_WINDOW_MS = 50;
const SLIM_MAX_WAIT_MS = 250;
const MAX_BODY = 1 << 20;
const DEFAULT_SESSION_LIMIT = 400;
/** Cap on the persisted loaded-set fallback, one entry per main Session. */
const MAX_STATE_SESSIONS = 200;

/** Resolve a Cordis service without throwing when it is absent. */
function service(ctx, key) {
  try {
    if (typeof ctx.get === 'function') return ctx.get(key);
    return ctx[key];
  } catch {
    return undefined;
  }
}

/** Names of a definition list. */
function namesOf(definitions) {
  const out = new Set();
  for (const definition of definitions ?? []) {
    if (typeof definition?.name === 'string') out.add(definition.name);
  }
  return out;
}

/**
 * Resolve underlying tool definitions visible to a scope, bypassing any PTC
 * root wrapper (`[run_code]`) when the host exposes `tools.visible()`. Falls
 * back to `tools.getAll()` on older hosts.
 */
function definitionsIn(tools, scope) {
  if (typeof tools?.visible === 'function') {
    const map = scope === undefined ? tools.visible() : tools.visible(scope);
    const defs = [];
    if (map !== null && map !== undefined && typeof map[Symbol.iterator] === 'function') {
      for (const [toolName, candidate] of map) {
        if (typeof candidate?.name === 'string') {
          defs.push(candidate);
        } else if (typeof tools?.registered === 'function') {
          try {
            const resolved = scope === undefined
              ? tools.registered(toolName)
              : tools.registered(toolName, scope);
            if (resolved !== undefined) defs.push(resolved);
          } catch {
            // Skip ambiguous candidates that cannot be resolved in this scope.
          }
        }
      }
    }
    return defs;
  }
  if (typeof tools?.getAll === 'function') {
    return (scope === undefined ? tools.getAll() : tools.getAll(scope)) ?? [];
  }
  return [];
}

/** Detect whether a scope's selected root registry exposes the reserved PTC entry (`run_code`). */
function isPtcRoot(tools, scope) {
  if (typeof tools?.getAll !== 'function') return false;
  try {
    const rootNames = namesOf(scope === undefined ? tools.getAll() : tools.getAll(scope));
    return rootNames.has(RESERVED_TOOL);
  } catch {
    return false;
  }
}

/** Detect an Agent's active root view ('ptc' | 'native' | 'unknown') with capability probing. */
function detectAgentView(tools, agent) {
  if (typeof tools?.getAll !== 'function') return 'unknown';
  try {
    const viewNames = namesOf(tools.getAll(agent));
    if (viewNames.has(RESERVED_TOOL)) return 'ptc';
    return viewNames.size > 0 ? 'native' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Resolve one underlying tool definition in a scope, preferring
 * `tools.registered()` (which bypasses a PTC root wrapper) and falling back to
 * `tools.get()` on older hosts.
 */
function definitionOf(tools, scope, name) {
  try {
    if (typeof tools?.registered === 'function') {
      const found = scope !== undefined ? tools.registered(name, scope) : tools.registered(name);
      if (found !== undefined) return found;
      return scope !== undefined ? tools.registered(name) : undefined;
    }
    const found = typeof tools?.get === 'function' ? tools.get(name, scope) : undefined;
    if (found !== undefined) return found;
    return typeof tools?.get === 'function' ? tools.get(name) : undefined;
  } catch {
    return undefined;
  }
}

/** Read a JSON request body. */
async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('request body too large');
    chunks.push(chunk);
  }
  if (size === 0) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** Send one JSON response. */
function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

/** Send one JSON error. */
function sendError(res, status, message) {
  sendJson(res, status, { ok: false, error: message });
}

/**
 * Make an unexpected error safe for the HTTP client: the panel is the only
 * reader, but an absolute path (`/Users/<name>/.dsh/...`) or a home directory
 * in an `ENOENT` / `EACCES` message still leaks the local account layout into
 * browser storage and screenshots. Absolute paths become their basename; a
 * home directory becomes `~`.
 * @param {unknown} error - thrown value.
 * @returns {string} redacted message.
 */
function redactError(error) {
  const text = String(error?.message ?? error ?? 'internal error');
  const home = process.env.HOME ?? '';
  let out = text;
  if (home.length > 0) out = out.split(home).join('~');
  // POSIX absolute paths (keep the drive-free form); Windows paths are left as-is.
  out = out.replace(/(?<![\w~])\/(?:[\w.@+-]+\/)+[\w.@+-]*/gu, match => `…/${match.slice(match.lastIndexOf('/') + 1)}`);
  return out;
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {object} [config] - unused for now; policy lives in the profile file.
 */
export function apply(ctx, config = {}) {
  const tools = service(ctx, 'tools');
  const agentPresets = service(ctx, 'agentPresets');
  const agents = service(ctx, 'agents');
  const promptService = service(ctx, 'systemPrompt');
  const profileContext = service(ctx, 'profileContext');
  const home = profileContext?.home ?? process.env.DSH_HOME ?? join(homedir(), '.dsh');
  const policyFile = policyPath(profileContext?.dir, profileContext?.name, home);
  const summariesFile = summariesPath(profileContext?.dir, profileContext?.name, home);
  const slimFile = slimPath(profileContext?.dir, profileContext?.name, home);
  const draftFile = draftPath(profileContext?.dir, profileContext?.name, home);
  /** Per-tool summary overrides; empty when nobody edited the panel yet. */
  let summaryState = readSummaries(summariesFile);
  /** Per-tool slim resident description overrides and adjustable length cap. */
  let slimState = readSlimDescriptions(slimFile);
  /** Saved drafting route; absent means "follow the profile default". */
  let draftState = readDraftRoute(draftFile);
  const stateFile = join(policyFile, '..', 'tool-governance-state.json');
  const sessionsRoot = join(home, 'sessions');
  /** In-process mtime-keyed cache for static plugin -> tool scanning. */
  const pluginSourceCache = new Map();

  /** Degradations observed while probing upstream capabilities. */
  const degraded = [];
  const addDegraded = (message) => {
    if (!degraded.includes(message)) degraded.push(message);
  };
  const probe = (ok, capability) => {
    if (!ok) addDegraded(`upstream capability missing: ${capability}`);
    return ok;
  };

  const canScan = probe(
    (typeof tools?.visible === 'function' || typeof tools?.getAll === 'function')
      && (typeof tools?.registered === 'function' || typeof tools?.get === 'function'),
    'tools.getAll/get',
  );
  const canRestrict = probe(typeof tools?.restrict === 'function', 'tools.restrict');
  const canRegister = probe(typeof tools?.register === 'function', 'tools.register');
  const canPresets = probe(typeof agentPresets?.list === 'function' && typeof agentPresets?.composedPreset === 'function', 'agentPresets.list/composedPreset');
  const canAgents = probe(typeof agents?.list === 'function', 'agents.list');

  let policyState = { policy: emptyPolicy(), warnings: [], corrupt: false, exists: false, readable: true };
  try {
    policyState = readPolicy(policyFile);
  } catch (error) {
    degraded.push(`policy read failed: ${error?.message ?? error}`);
  }
  let policy = policyState.policy;
  /** True once a readable, non-corrupt policy document has been adopted at least once. */
  let policyWasAdopted = policyState.exists === true && policyState.readable === true && policyState.corrupt !== true;
  // `/state` stays honest when the file is deleted or replaced while the host
  // is running: `policyState` is otherwise a start-up snapshot.
  let policyStamp = policyFileStamp();
  /** @type {Map<string, object>} */
  const agentStates = new Map();
  /** True once this plugin instance starts tearing down; blocks zombie re-attaches onto living Agents. */
  let pluginDisposed = false;
  /** Agent ids currently in synchronous attach setup before `agentStates.set()` lands. */
  const attachingAgents = new Set();
  /** @type {Map<string, { presetNames: Set<string>, globalNames: Set<string>, own: Set<string>, reliable: boolean }>} */
  const warm = new Map();
  /** @type {Map<string, Promise<void>>} */
  const warming = new Map();
  let scanCache;
  let scanRun;

  const logger = (message) => {
    try {
      ctx.logger?.('tool-governance')?.warn?.(message);
    } catch {
      // Logging must never break a tool pipeline.
    }
  };

  // DSH 0.4 auxiliary-model slot for drafting routes. Lazy and fully optional:
  // older hosts have no such service and every failure falls back to the
  // existing profile-default selection.
  const draftAux = createDraftAuxRoute({
    ctx,
    getService: () => service(ctx, 'auxiliaryModel'),
    logger,
  });
  ctx.effect(() => () => draftAux.dispose());

  // DSH 0.4 ships `sessionData`. Declare the loader fold once so
  // `readonlyView().getState(key)` can serve it from the host fold cache.
  // Registration is pure in-memory recomputation (no persisted state version);
  // older hosts without the service keep the event-replay fallback.
  try {
    const sessionData = service(ctx, 'sessionData');
    if (typeof sessionData?.register === 'function') {
      const registered = sessionData.register(LOADED_STATE_DEFINITION);
      const release = typeof registered === 'function'
        ? registered
        : (typeof registered?.dispose === 'function' ? () => registered.dispose() : undefined);
      if (release !== undefined) {
        ctx.effect(() => () => {
          try {
            release();
          } catch {
            // The host already released the registration.
          }
        });
      } else if (registered !== null && typeof registered === 'object' && typeof registered.then === 'function') {
        Promise.resolve(registered).catch(() => {});
      }
    }
  } catch (error) {
    addDegraded(`sessionData register failed: ${error?.message ?? error}`);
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
   *
   * The host renders `tool:*` sections through `guidanceText()`, which returns
   * an empty string as soon as the viewing scope cannot resolve the tool — the
   * moment our `restrict({ deny })` lands. Waiting for the assemble waterfall
   * to see the original text therefore only works for a tool that was resident
   * when this Agent was attached. The definition itself still carries the text,
   * so read it from the registration: a string is used verbatim, a provider is
   * evaluated with the tool's own name as the sole available name.
   * @param {object} definition - tool definition carrying `name` and `guidance`.
   * @returns {{ section: string, text: string } | undefined} guidance text, or undefined when the tool has none.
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
   * Remember the withdrawn guidance of every tool this Agent can currently see.
   * Called before a mask is computed, while `tools.getAll(agent)` still resolves
   * the definitions. An entry captured here is never overwritten: the assemble
   * listener only adds sections the registration path did not provide.
   * @param {object} state - per-Agent governance state.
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
      // Remember which tool contributed each section so a later load can
      // deliver a shared section (one `guidance.section` for several tools).
      state.guidanceSources.set(entry.section, definition.name);
      if (!state.withdrawnSectionTexts.has(entry.section)) {
        state.withdrawnSectionTexts.set(entry.section, entry.text);
      }
    }
  }

  /** Preset-scope tool names from the warm cache, registering a refresh when missing. */
  function warmOf(presetId) {
    const current = warm.get(presetId);
    if (current !== undefined) return current;
    void ensureWarm(presetId);
    return undefined;
  }

  /**
   * Merge one Agent's live view into the preset cache. A re-leased scope for a
   * running preset can come back narrow, so the Agent's own view is the
   * authoritative account of what the preset provides; merging keeps names
   * learned earlier instead of letting the narrower view replace them.
   */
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
      scopeDefs: known?.scopeDefs,
      scopeComplete: known?.scopeComplete,
      source: 'agent',
    });
  }

  /** Cache one preset's unscoped and preset-scope views. */
  function ensureWarm(presetId) {
    if (!canPresets || typeof agentPresets.acquireScope !== 'function') return Promise.resolve();
    const pending = warming.get(presetId);
    if (pending !== undefined) return pending;
    const task = (async () => {
      try {
        const lease = await agentPresets.acquireScope(presetId);
        try {
          let scoped;
          let scopeDefs;
          let scopeComplete = false;
          let scopedIsPtc = false;
          let toolMap = new Map();
          if (typeof tools?.visible === 'function' || typeof tools?.getAll === 'function') {
            try {
              const scopedDefs = definitionsIn(tools, lease.key);
              scoped = namesOf(scopedDefs);
              scopeDefs = new Map();
              for (const def of scopedDefs) {
                if (typeof def?.name === 'string') scopeDefs.set(def.name, def);
              }
              for (const row of describeTools(scopedDefs).tools) toolMap.set(row.name, row);
              scopeComplete = true;
              scopedIsPtc = isPtcRoot(tools, lease.key);
            } catch {
              scoped = globalNames() ?? new Set();
            }
          }
          const global = globalNames() ?? new Set();
          // Re-read after the await: `seedWarmFromAgent` may have written an
          // authoritative Agent view while the lease was being acquired, and
          // that entry must not be replaced by this narrower scope result.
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
          // When the preset scope lease returned a complete, reliable view,
          // rebuild the cached sets from live reality (global + scoped + live
          // agent views) so tools from uninstalled plugins are pruned instead
          // of lingering forever in a monotonic union. Only fall back to
          // merging `latest` when the lease view is incomplete or narrowed.
          const authoritativeScope = scopeComplete === true && scopedReliable === true && scoped !== undefined;
          const presetNames = authoritativeScope
            ? new Set([...global, ...scoped, ...liveAgentNames])
            : new Set([...(latest?.presetNames ?? []), ...global, ...(scoped ?? [])]);
          const own = new Set([...presetNames].filter(item => !global.has(item)));
          // A cached entry that already holds an Agent view stays reliable even
          // when this narrower lease no longer shows the tools.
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
          // The lease view is the only account of what the *preset scope* owns;
          // an Agent view also carries that Agent's own-layer registrations.
          // Keep it apart so the panel can tell an own-layer exemption from a
          // preset-provided tool.
          const scopeNames = authoritativeScope
            ? new Set(scoped)
            : new Set([...(latest?.scopeNames ?? []), ...(scoped ?? global)]);
          let nextScopeDefs;
          if (authoritativeScope) {
            nextScopeDefs = scopeDefs;
          } else {
            const mergedScopeDefs = new Map(latest?.scopeDefs ?? []);
            if (scopedReliable && scopeDefs !== undefined) {
              for (const [defName, def] of scopeDefs) mergedScopeDefs.set(defName, def);
            }
            nextScopeDefs = mergedScopeDefs.size > 0 ? mergedScopeDefs : latest?.scopeDefs;
          }
          warm.set(presetId, { presetNames, globalNames: global, own, reliable, isPtc, toolMap: mergedMap, scopeNames, scopeDefs: nextScopeDefs, scopeComplete: latest?.scopeComplete === true || scopeComplete, source: latest?.source === 'agent' ? 'agent' : 'scope' });
        } finally {
          await lease?.[Symbol.asyncDispose]?.();
        }
      } catch (error) {
        // No declarative preset (a single-agent deployment): rebuild from the
        // live global view plus any active Agent's live view so uninstalled
        // plugin tools are pruned even after an earlier Agent seeded `warm`.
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

  /** Refresh every preset, then reapply masks that depended on the cache. */
  async function refreshAllWarm() {
    if (pluginDisposed || !canPresets) return;
    let presetIds = [];
    try {
      presetIds = (await agentPresets.list()).filter(preset => !preset.broken).map(preset => preset.id);
    } catch (error) {
      logger(`preset list failed: ${error?.message ?? error}`);
      return;
    }
    if (pluginDisposed) return;
    await Promise.all(presetIds.map(id => ensureWarm(id)));
    if (pluginDisposed) return;
    for (const state of agentStates.values()) applyAgent(state);
  }

  /**
   * Every name a preset is known to provide: the unscoped globals plus all
   * preset-scope names observed so far. Deferred tools are absent from a
   * restricted Agent view, so existence must be answered from this cache,
   * never from the current view alone.
   */
  function knownNamesFor(presetId) {
    const names = new Set(globalNames() ?? []);
    const cached = warm.get(presetId);
    for (const name of cached?.scopeNames ?? []) names.add(name);
    for (const name of cached?.presetNames ?? []) names.add(name);
    for (const name of cached?.toolMap?.keys() ?? []) names.add(name);
    return names;
  }

  /**
   * Keep the previous policy bytes beside the file before a write. The panel
   * can overwrite a damaged or higher-schema file, so the original must stay
   * recoverable without a second confirmation round.
   */
  function policyFileStamp() {
    try {
      const stat = statSync(policyFile);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return 'missing';
    }
  }

  function policyFileReadable() {
    return fileReadable(policyFile);
  }

  /** Whether `path` currently names a regular file. */
  function fileExists(path) {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  }

  /** Whether `path` can be opened for reading (ENOENT counts as readable). */
  function fileReadable(path) {
    try {
      const fd = openSync(path, 'r');
      closeSync(fd);
      return true;
    } catch (error) {
      return error?.code === 'ENOENT';
    }
  }

  /** Re-read when content, existence, or permission changed. */
  function refreshPolicyIfNeeded() {
    const stamp = policyFileStamp();
    if (stamp !== policyStamp
      || policyState.readable === false
      || (policyState.exists === true && !policyFileReadable())) {
      adoptPolicyFromDisk();
    }
  }

  /**
   * Re-read the policy document after an outside change (deletion, external
   * edit) and reapply it, so the panel and the running Agents agree with the
   * file on disk. Deliberate writes set the stamp themselves and skip this.
   */
  function adoptPolicyFromDisk() {
    if (pluginDisposed) return;
    let next;
    try {
      next = readPolicy(policyFile);
    } catch (error) {
      next = { policy: emptyPolicy(), warnings: [`policy read failed: ${error?.message ?? error}`], corrupt: true, exists: true, readable: false };
    }
    policyState = next;
    policyStamp = policyFileStamp();
    // A file that exists but cannot be read is not an empty policy. Keep the
    // last known policy and its masks; otherwise an EACCES or EIO turns into a
    // fail-open that exposes every deferred and disabled tool. The same holds
    // for a file that parses but is corrupt or newer than this build: the
    // zero-intervention fallback is right for a cold start, but replacing a
    // policy that was governing a moment ago with it would silently unmask.
    if (next.exists === true && (next.readable === false || next.corrupt === true) && policyWasAdopted) return;
    policy = next.policy;
    policyWasAdopted = true;
    for (const state of agentStates.values()) {
      syncAgentLoader(state);
      applyAgent(state);
    }
  }

  function policyFileExists() {
    return fileExists(policyFile);
  }

  /**
   * Copy `source` to `target` through a temp file and a rename, so a crash
   * mid-copy never leaves a truncated `.bak` that looks like a complete one.
   * @param {string} source - file to copy.
   * @param {string} target - destination path.
   * @returns {boolean} true once the target holds the full copy.
   */
  function copyFileAtomically(source, target) {
    const tmp = `${target}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
    try {
      copyFileSync(source, tmp);
      const fd = openSync(tmp, 'r+');
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, target);
      return true;
    } catch (error) {
      try {
        unlinkSync(tmp);
      } catch {
        // Already renamed or never created.
      }
      throw error;
    }
  }

  function backupPolicyFile() {
    try {
      // Use the real file state: an external creator may have made the file
      // appear after the last snapshot, and that file must not be overwritten
      // without a backup.
      if (!policyFileExists()) return false;
      if (!policyFileReadable()) return false;
      copyFileAtomically(policyFile, `${policyFile}.bak`);
      return true;
    } catch (error) {
      logger(`policy backup failed: ${error?.message ?? error}`);
      return false;
    }
  }

  /** Keep the previous override bytes beside the file before a write. */
  function backupSummariesFile() {
    try {
      // Use the live file state, never the startup snapshot: the file may have
      // been created or removed since then, and a stale `exists` either skipped
      // a required backup or reported one that never happened.
      if (!fileExists(summariesFile)) return false;
      if (!fileReadable(summariesFile)) return false;
      copyFileAtomically(summariesFile, `${summariesFile}.bak`);
      return true;
    } catch (error) {
      logger(`summaries backup failed: ${error?.message ?? error}`);
      return false;
    }
  }

  /** Keep the previous drafting route beside the file before a write. */
  function backupDraftFile() {
    try {
      if (!fileExists(draftFile)) return false;
      if (!fileReadable(draftFile)) return false;
      copyFileAtomically(draftFile, `${draftFile}.bak`);
      return true;
    } catch (error) {
      logger(`draft route backup failed: ${error?.message ?? error}`);
      return false;
    }
  }

  /** Keep the previous slim descriptions beside the file before a write. */
  function backupSlimFile() {
    try {
      if (!fileExists(slimFile)) return false;
      if (!fileReadable(slimFile)) return false;
      copyFileAtomically(slimFile, `${slimFile}.bak`);
      return true;
    } catch (error) {
      logger(`slim descriptions backup failed: ${error?.message ?? error}`);
      return false;
    }
  }

  /**
   * Unwrap `EnvironmentToolRegistry` (or prior wrapper) `origin` chains to
   * obtain the underlying registered ToolDefinition before deriving a shadow
   * copy; re-registering an already-wrapped definition would wrap it twice.
   */
  function unwrapOrigin(def) {
    let raw = def;
    const seen = new Set();
    while (raw && typeof raw === 'object' && raw.origin && !seen.has(raw.origin)) {
      seen.add(raw);
      raw = raw.origin;
    }
    return raw;
  }

  /** True when the tool's `description` is a dynamic getter on the definition or its prototype chain. */
  function hasDynamicDescription(def) {
    let cur = unwrapOrigin(def);
    while (cur && cur !== Object.prototype) {
      const desc = Object.getOwnPropertyDescriptor(cur, 'description');
      if (desc !== undefined) return typeof desc.get === 'function';
      cur = Object.getPrototypeOf(cur);
    }
    return false;
  }

  /**
   * Derive a zero-loss shallow copy overriding only top-level `description`,
   * preserving prototype, parameter schema, `execute`, `output`, `guidance`
   * and `origin` lineage.
   */
  function copySlimDefinition(def, slimDescription) {
    const raw = unwrapOrigin(def);
    const descriptors = Object.getOwnPropertyDescriptors(raw);
    descriptors.description = {
      value: slimDescription,
      enumerable: true,
      configurable: true,
      writable: false,
    };
    descriptors.origin = {
      value: raw,
      enumerable: true,
      configurable: true,
      writable: false,
    };
    return Object.create(Object.getPrototypeOf(raw), descriptors);
  }

  /** Resolve the original top-level description string for a tool name. */
  function originalDescriptionOf(name, presetId, scope) {
    const def = definitionOf(tools, undefined, name)
      ?? (presetId !== undefined ? warmOf(presetId)?.scopeDefs?.get(name) : undefined)
      ?? (scope !== undefined ? definitionOf(tools, scope, name) : undefined);
    if (def !== undefined) {
      const raw = unwrapOrigin(def);
      if (typeof raw?.description === 'string') return raw.description;
      if (typeof def.description === 'string') return def.description;
    }
    const cached = presetId !== undefined ? warmOf(presetId)?.toolMap?.get(name)?.description : undefined;
    if (typeof cached === 'string') return cached;
    const scanned = scanCache?.descriptions !== undefined && Object.hasOwn(scanCache.descriptions, name)
      ? scanCache.descriptions[name]
      : undefined;
    return typeof scanned === 'string' ? scanned : '';
  }

  /** Determine whether a tool is eligible for `slim` resident shadowing. */
  function slimEligibilityOf(name, { exempt = false, upstream = false, conflictLoader = false, definition } = {}) {
    if (name === RESERVED_TOOL || name === LOADER_TOOL) return { eligible: false, reason: 'reserved' };
    if (conflictLoader || isConflictLoader(name)) return { eligible: false, reason: 'conflict-loader' };
    if (exempt) return { eligible: false, reason: 'exempt' };
    if (upstream) return { eligible: false, reason: 'upstream' };
    if (definition !== undefined && hasDynamicDescription(definition)) {
      return { eligible: false, reason: 'dynamic-description' };
    }
    return { eligible: true, reason: null };
  }

  /**
   * Apply the host's auxiliary-model control selector (declared task reasoning
   * policy and live preference) by preparing the call through the public LLM
   * service. The empty-reply retry passes `reasoningEffort: 'off'` explicitly
   * and deliberately bypasses configure so the forced-off retry still works.
   * Older hosts or control validation failures fall back to `llm.stream()`.
   * @param {object} llm - LLM service.
   * @param {{ provider: string, model: string, configure?: Function }} selection - drafting route.
   * @param {{ system: string, messages: Array<object>, temperature: number, maxTokens: number, reasoningEffort?: string, signal: AbortSignal, purpose: string }} options - request inputs.
   * @returns {Promise<AsyncIterable<object>>} stream of model chunks.
   */
  async function openDraftStream(llm, selection, options) {
    const { system, messages, temperature, maxTokens, reasoningEffort, signal, purpose } = options;
    const controls = {
      provider: selection.provider,
      model: selection.model,
      temperature,
      maxTokens,
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    };
    const payload = { system, messages, signal, purpose };
    if (
      reasoningEffort === undefined
      && typeof selection.configure === 'function'
      && typeof llm.prepareCall === 'function'
    ) {
      try {
        const prepared = await llm.prepareCall(controls, signal, selection.configure);
        return prepared.stream({ ...prepared.config, ...payload });
      } catch {
        // Control validation rejected the host's own policy (for example an
        // unsupported explicit effort override). Drafting must stay available,
        // so fall through to the plain stream without configure.
      }
    }
    return llm.stream({ ...controls, ...payload });
  }

  /**
   * Draft concise top-level descriptions for `slim` resident tools using the
   * configured drafting route. Returns candidate drafts without writing disk.
   * Oversized entries trigger one targeted compression retry; remaining
   * over-limit entries are returned intact (never silently hard-truncated) so
   * the UI can highlight and block saving until edited.
   */
  async function draftSlimDescriptions(selection, items, maxLength = DEFAULT_SLIM_MAX_LENGTH, language = DEFAULT_DRAFT_LANGUAGE) {
    const llm = service(ctx, 'llm');
    const cap = resolveSlimMaxLength(maxLength).maxLength;
    const runPass = async (systemPrompt, userPayload, outputBudget) => {
      const attempt = async reasoningEffort => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45_000);
        let text = '';
        let reasoningChars = 0;
        let finish = 'unknown';
        try {
          const stream = await openDraftStream(llm, selection, {
            system: systemPrompt,
            messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(userPayload) }] }],
            temperature: 0.2,
            maxTokens: outputBudget,
            reasoningEffort,
            signal: controller.signal,
            purpose: 'tool-governance-slim',
          });
          for await (const chunk of stream) {
            if (chunk?.type === 'text-delta') text += chunk.text ?? '';
            if (chunk?.type === 'reasoning-delta') reasoningChars += (chunk.text ?? '').length;
            if (chunk?.type === 'finish') {
              finish = chunk.reason?.kind ?? 'stop';
              if (chunk.reason?.kind === 'error') {
                throw new Error(chunk.reason.failure?.message ?? 'model stream failed');
              }
              if (chunk.reason?.kind === 'aborted') {
                throw new Error('model stream aborted: the reply did not finish within 45 s');
              }
            }
          }
        } finally {
          clearTimeout(timer);
        }
        return { text, finish, reasoningChars };
      };
      let { text, finish, reasoningChars } = await attempt(undefined);
      if (text.trim().length === 0) {
        try {
          const retry = await attempt('off');
          if (retry.text.trim().length > 0) ({ text, finish, reasoningChars } = retry);
        } catch {
          // Keep original diagnostic.
        }
      }
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start < 0 || end <= start) {
        throw new Error(
          text.trim().length === 0
            ? `model returned empty text (finish=${finish}, reasoningChars=${reasoningChars})`
            : 'model reply did not contain a JSON object',
        );
      }
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('model reply JSON must be an object');
      }
      return parsed;
    };

    const system = slimDraftPrompt(cap, { language });
    const payload = items.map(item => ({
      name: item.name,
      description: truncateCodePoints(item.description ?? '', 4000),
    }));
    const outputBudget = Math.min(4000, Math.max(800, items.length * Math.ceil(cap * 1.4)));
    const parsed = await runPass(system, payload, outputBudget);
    const wanted = new Set(items.map(item => item.name));
    const drafts = {};
    for (const [name, value] of Object.entries(parsed)) {
      if (!wanted.has(name) || typeof value !== 'string') continue;
      const cleaned = normalizeDescription(value);
      if (cleaned.length > 0) setOwn(drafts, name, cleaned);
    }

    const oversized = Object.entries(drafts).filter(([, text]) => codePointLength(text) > cap);
    if (oversized.length > 0) {
      try {
        const shrinkSystem = slimShrinkPrompt(cap, { language });
        const shrinkPayload = oversized.map(([name, draft]) => ({
          name,
          currentChars: codePointLength(draft),
          maxChars: cap,
          draft,
        }));
        const shrinkBudget = Math.min(4000, Math.max(800, oversized.length * Math.ceil(cap * 1.4)));
        const shrunk = await runPass(shrinkSystem, shrinkPayload, shrinkBudget);
        for (const [name, prev] of oversized) {
          if (!Object.hasOwn(shrunk, name) || typeof shrunk[name] !== 'string') continue;
          const next = normalizeDescription(shrunk[name]);
          if (next.length === 0) continue;
          if (codePointLength(next) <= cap || codePointLength(next) < codePointLength(prev)) {
            setOwn(drafts, name, next);
          }
        }
      } catch {
        // Keep pass-1 drafts intact so the user still sees them and can edit.
      }
    }
    return drafts;
  }

  /**
   * Provider and model a drafting pass would use. The panel's saved route wins,
   * then the plugin's own config, then the host's auxiliary-model slot (DSH
   * 0.4+), then the profile's default selection. The `source` field lets the
   * panel show why a route is in effect.
   * @returns {Promise<{ enabled: boolean, provider?: string, model?: string, source?: string, reason?: string }>} resolved plan.
   */
  async function draftPlan() {
    const configuredProvider = typeof config?.draftProvider === 'string' ? config.draftProvider.trim() : '';
    const configuredModel = typeof config?.draftModel === 'string' ? config.draftModel.trim() : '';
    const llm = service(ctx, 'llm');
    const hasLlm = llm !== undefined && typeof llm.stream === 'function';
    let selection;
    let source;
    let profileSelection;
    let configure;
    if (draftState.route !== undefined) {
      selection = draftState.route;
      source = 'saved';
    } else if (configuredProvider.length > 0 && configuredModel.length > 0) {
      selection = { provider: configuredProvider, model: configuredModel };
      source = 'config';
    } else {
      try {
        const picked = service(ctx, 'agentDefaultModel')?.currentSelection?.();
        if (typeof picked?.provider === 'string' && typeof picked?.model === 'string') {
          profileSelection = { provider: picked.provider, model: picked.model };
        }
      } catch {
        profileSelection = undefined;
      }
      let auxRoute;
      if (hasLlm) {
        try {
          auxRoute = await draftAux.resolve(profileSelection);
        } catch {
          auxRoute = undefined;
        }
      }
      if (auxRoute !== undefined) {
        selection = { provider: auxRoute.provider, model: auxRoute.model };
        source = 'auxiliary';
        configure = auxRoute.configure;
      } else if (profileSelection !== undefined) {
        selection = profileSelection;
        source = 'profile';
      }
    }
    // `source` is always present so a JSON reply stays explicit: the panel
    // merges replies into its previous plan, and an omitted key would keep a
    // stale `saved` route after a reset.
    // The tier travels with the plan: the panel needs it to size a batch and to
    // label the prompt, and the host needs the same value to reject an
    // oversized request.
    const lengthTier = isLengthTier(draftState.lengthTier) ? draftState.lengthTier : DEFAULT_LENGTH_TIER;
    const tiers = lengthTierList();
    const language = isDraftLanguage(draftState.language) ? draftState.language : DEFAULT_DRAFT_LANGUAGE;
    const languages = draftLanguageList();
    if (!hasLlm) return { enabled: false, source: source ?? 'none', reason: 'llm service unavailable', lengthTier, tiers, language, languages };
    if (selection === undefined) return { enabled: false, source: source ?? 'none', reason: 'no default model selected in this profile', lengthTier, tiers, language, languages };
    const plan = { enabled: true, provider: selection.provider, model: selection.model, source, lengthTier, tiers, language, languages };
    // The control selector is internal: JSON replies and object spreads for the
    // panel must never see a function, while draft requests read `plan.configure`.
    if (typeof configure === 'function') {
      Object.defineProperty(plan, 'configure', { value: configure, enumerable: false });
    }
    return plan;
  }

  /** Route object handed to a drafting pass, carrying the host control selector when present. */
  function draftSelection(plan) {
    return {
      provider: plan.provider,
      model: plan.model,
      ...(typeof plan.configure === 'function' ? { configure: plan.configure } : {}),
    };
  }

  /**
   * Provider groups a panel may choose from, mirroring the model catalog the
   * rest of the Web UI shows. Every probe degrades on its own: a provider
   * whose catalog lookup fails is reported, not fatal.
   * @returns {Promise<{ groups: Array<{ id: string, name: string, models: Array<{ id: string, name: string }> }>, failures: Array<{ id: string, name: string, message: string }> }>} catalog.
   */
  async function draftCatalog() {
    const llm = service(ctx, 'llm');
    if (llm === undefined || typeof llm.listProviders !== 'function') return { groups: [], failures: [] };
    let providers;
    try {
      providers = await llm.listProviders();
    } catch (error) {
      return { groups: [], failures: [{ id: '', name: '', message: String(error?.message ?? error) }] };
    }
    const groups = [];
    const failures = [];
    for (const provider of Array.isArray(providers) ? providers : []) {
      const id = typeof provider?.id === 'string' ? provider.id : '';
      if (id.length === 0) continue;
      const name = typeof provider?.name === 'string' && provider.name.length > 0 ? provider.name : id;
      if (typeof llm.listModels !== 'function') continue;
      try {
        const models = await llm.listModels(id);
        const entries = (Array.isArray(models) ? models : [])
          .map(model => ({
            id: typeof model?.id === 'string' ? model.id : '',
            name: typeof model?.name === 'string' && model.name.length > 0 ? model.name : (typeof model?.id === 'string' ? model.id : ''),
          }))
          .filter(model => model.id.length > 0);
        if (entries.length > 0) groups.push({ id, name, models: entries });
      } catch (error) {
        failures.push({ id, name, message: String(error?.message ?? error) });
      }
    }
    return { groups, failures };
  }

  /**
   * Ask the model for one-line summaries. Every reply is a candidate: the
   * caller shows it in an editable field and nothing is written until saved.
   * @param {{ provider: string, model: string, configure?: Function }} selection - route to use.
   * @param {Array<{ name: string, description: string }>} items - tools to describe.
   * @returns {Promise<Record<string,string>>} name to draft.
   */
  async function draftSummaries(
    selection,
    items,
    tier = DEFAULT_LENGTH_TIER,
    {
      includeClusterHints = false,
      clusterHints = {},
      language = DEFAULT_DRAFT_LANGUAGE,
      siblingTools = [],
      clusterToolCounts = undefined,
    } = {},
  ) {
    const llm = service(ctx, 'llm');
    const spec = isLengthTier(tier) ? LENGTH_TIERS[tier] : LENGTH_TIERS[DEFAULT_LENGTH_TIER];
    const byName = new Map(items.map(item => [item.name, item]));
    const clusters = buildClusters(items.map(item => item.name));
    const siblingsByCluster = new Map();
    for (const sibling of Array.isArray(siblingTools) ? siblingTools : []) {
      if (!sibling || typeof sibling.name !== 'string' || byName.has(sibling.name)) continue;
      const cid = clusterIdOf(sibling.name);
      let list = siblingsByCluster.get(cid);
      if (list === undefined) {
        list = [];
        siblingsByCluster.set(cid, list);
      }
      list.push({
        name: sibling.name,
        ...(typeof sibling.summary === 'string' && sibling.summary.length > 0 ? { summary: sibling.summary } : {}),
      });
    }
    const eligibleHintClusters = new Set();
    const payload = clusters.map(cluster => {
      const siblings = siblingsByCluster.get(cluster.id) ?? [];
      const counted = clusterToolCounts && Object.hasOwn(clusterToolCounts, cluster.id) && typeof clusterToolCounts[cluster.id] === 'number'
        ? clusterToolCounts[cluster.id]
        : (cluster.tools.length + siblings.length);
      const isMultiTool = counted >= 2;
      if (includeClusterHints && isMultiTool) eligibleHintClusters.add(cluster.id);
      const hint = isMultiTool && clusterHints && Object.hasOwn(clusterHints, cluster.id)
        ? String(clusterHints[cluster.id] ?? '')
        : '';
      return {
        clusterId: cluster.id,
        clusterName: language === 'en' ? (cluster.catalogNameEn ?? cluster.catalogName ?? cluster.name) : (cluster.catalogName ?? cluster.name),
        ...(hint.length > 0 ? { clusterHint: hint } : {}),
        ...(includeClusterHints && isMultiTool ? { draftClusterHint: true } : {}),
        tools: cluster.tools.map(name => ({
          name,
          description: truncateCodePoints(byName.get(name)?.description ?? '', spec.descriptionChars),
        })),
        ...(siblings.length > 0 ? { siblingTools: siblings } : {}),
      };
    });
    const effectiveIncludeHints = includeClusterHints && eligibleHintClusters.size > 0;
    const system = summaryDraftPrompt(spec.id, { includeClusterHints: effectiveIncludeHints, language });
    // Cluster hints add one short paragraph per cluster on top of the tool
    // lines; without a larger budget the reply is cut at `max-tokens` exactly
    // when hints were requested.
    const outputBudget = effectiveIncludeHints ? Math.round(spec.maxTokens * 1.5) : spec.maxTokens;

    /**
     * One streaming attempt. Thinking is charged against the same output budget
     * as the answer on reasoning models, so a reply can carry reasoning and then
     * stop without ever emitting a body; the caller inspects `finish` and
     * `reasoningChars` to tell that apart from a genuinely malformed reply.
     */
    const attempt = async reasoningEffort => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45_000);
      let text = '';
      let reasoningChars = 0;
      let finish = 'unknown';
      try {
        const stream = await openDraftStream(llm, selection, {
          system,
          messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(payload) }] }],
          temperature: 0.2,
          maxTokens: outputBudget,
          reasoningEffort,
          signal: controller.signal,
          purpose: 'tool-governance-summaries',
        });
        for await (const chunk of stream) {
          if (chunk?.type === 'text-delta') text += chunk.text ?? '';
          if (chunk?.type === 'reasoning-delta') reasoningChars += (chunk.text ?? '').length;
          if (chunk?.type === 'finish') {
            finish = chunk.reason?.kind ?? 'stop';
            if (chunk.reason?.kind === 'error') {
              throw new Error(chunk.reason.failure?.message ?? 'model stream failed');
            }
            // The 45 s timer aborts the stream with reason `aborted`; that is
            // a failed attempt just like `error`, and must not fall through as
            // a malformed reply that triggers the thinking-off retry.
            if (chunk.reason?.kind === 'aborted') {
              throw new Error('model stream aborted: the reply did not finish within 45 s');
            }
          }
        }
      } finally {
        clearTimeout(timer);
      }
      return { text, finish, reasoningChars };
    };

    let { text, finish, reasoningChars } = await attempt(undefined);
    // A reply with no body at all usually means the model spent its whole output
    // budget thinking. Re-asking once with thinking off is cheap and fixes it;
    // models that do not advertise an "off" effort simply keep the first result.
    if (text.trim().length === 0) {
      try {
        const retry = await attempt('off');
        if (retry.text.trim().length > 0) ({ text, finish, reasoningChars } = retry);
      } catch {
        // Keep the original (empty) reply so the diagnostic below still fires.
      }
    }
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    // A valid JSON document that is not an object (string, number, array,
    // null) is a malformed reply: report it as such instead of fishing for
    // braces that are not there and calling it "no JSON object".
    if (start === -1 || end <= start) {
      const trimmed = text.trim();
      let scalar;
      try {
        scalar = JSON.parse(trimmed);
      } catch {
        scalar = undefined;
      }
      if (trimmed.length > 0 && (scalar === null || typeof scalar !== 'object' || Array.isArray(scalar))) {
        throw new Error(`model reply is not a JSON object: received ${Array.isArray(scalar) ? 'array' : scalar === null ? 'null' : typeof scalar}`);
      }
    }
    if (start === -1 || end <= start) {
      const chars = Array.from(text).length;
      const where = finish === 'max-tokens'
        ? `reply stopped at ${outputBudget} output tokens (finish=max-tokens, reasoning ${reasoningChars} chars, text ${chars} chars)`
        : `reply carried ${chars} chars of text and ${reasoningChars} chars of reasoning (finish=${finish})`;
      const head = text.trim().length === 0 ? '' : `; head=${JSON.stringify(text.trim().slice(0, 120))}`;
      throw new Error(`model reply contained no JSON object: ${where}${head}`);
    }
    let parsed;
    try {
      parsed = JSON.parse(text.slice(start, end + 1));
    } catch (error) {
      throw new Error(`model reply is not valid JSON: ${error?.message ?? error}`);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      // A valid JSON scalar or array is a malformed reply, not an empty draft
      // set: returning `{}` made the route answer 200 with nothing drafted.
      throw new Error(`model reply is not a JSON object: received ${Array.isArray(parsed) ? 'array' : typeof parsed}`);
    }
    const sanitizeText = (value, max) => {
      // Trailing punctuation is trimmed so a draft reads like a factory entry,
      // which never ends with a period.
      const summary = typeof value === 'string' ? normalizeSummary(value).replace(/[。．.、,，；;!！?？]+$/u, '') : '';
      // Code-point truncation; drop unpaired surrogates a model can emit via
      // JSON escapes so the stored draft never contains half an emoji.
      const clean = Array.from(summary)
        .filter(char => {
          const code = char.codePointAt(0) ?? 0;
          return code < 0xD800 || code > 0xDFFF;
        })
        .join('');
      return clean.length > 0 ? truncateCodePoints(clean, max) : '';
    };
    const toolMap = effectiveIncludeHints && parsed?.tools !== null && typeof parsed?.tools === 'object' && !Array.isArray(parsed?.tools)
      ? parsed.tools
      : parsed;
    const drafts = {};
    for (const item of items) {
      const clean = sanitizeText(toolMap?.[item.name], SUMMARY_MAX_LENGTH);
      if (clean.length > 0) drafts[item.name] = clean;
    }
    const draftedClusters = {};
    if (effectiveIncludeHints && parsed?.clusters !== null && typeof parsed?.clusters === 'object' && !Array.isArray(parsed?.clusters)) {
      for (const cluster of clusters) {
        if (!eligibleHintClusters.has(cluster.id)) continue;
        const clean = sanitizeText(parsed.clusters[cluster.id], CLUSTER_HINT_MAX_LENGTH);
        if (clean.length > 0) draftedClusters[cluster.id] = clean;
      }
    }
    return { drafts, clusterHints: draftedClusters };
  }

  /**
   * Read `tg_load_tools` unlock history via capability probes, preferring the
   * registered `sessionData` state (`readonlyView().getState()`, DSH 0.4+),
   * then the legacy `evaluateState()` path, then async `readEvents()`, and
   * keeping legacy readers (`snapshotEvents()`, `events()`) as fallbacks for
   * older hosts and custom Session implementations.
   */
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
          } catch {
            // Fall through to the legacy fold or event readers.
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
        // Fall through to the next reader.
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
        // Fall through to the next reader.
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
        // Fall through to the next reader.
      }
    }
    if (typeof session?.events === 'function') {
      // Older hosts: retained only so a custom Session implementation that
      // still exposes the reader keeps working.
      try {
        const value = session.events();
        if (Array.isArray(value)) {
          const replayed = replayLoads(value, expand);
          if (replayed.readable) return { readable: true, loaded: replayed.loaded, hasEvents: value.length > 0, source: 'events' };
        }
      } catch {
        // Fall through to the unreadable result.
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
    // Existence comes from the preset cache: a preset-scope tool never appears
    // in the global view, and dropping it would leave the tool folded forever.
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

  /** Persisted fallback of loaded names keyed by Session id. */
  function readLoadedStore() {
    try {
      const parsed = JSON.parse(readFileSync(stateFile, 'utf8'));
      return parsed !== null && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  /**
   * Persist the loaded-set fallback atomically (temp file, fsync, rename).
   *
   * Main sessions only: a subagent is short-lived, a `fork` child can rebuild
   * its loaded set from the durable session log, and parallel fan-out would
   * otherwise grow the file and race on read-modify-write (§2.5 v1.36).
   * Writes are serialized so two sessions cannot lose each other's entry.
   */
  let loadedWriteQueue = Promise.resolve();
  function writeLoadedStore(sessionId, names) {
    const snapshot = [...names].sort();
    loadedWriteQueue = loadedWriteQueue
      .then(() => writeLoadedStoreNow(sessionId, snapshot))
      .catch(error => logger(`loaded-state fallback write failed: ${error?.message ?? error}`));
    return loadedWriteQueue;
  }

  function writeLoadedStoreNow(sessionId, snapshot) {
    const tmp = `${stateFile}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
    try {
      const all = readLoadedStore();
      // Bound the fallback: only main sessions are recorded and the file is
      // rewritten on every unlock, so an unbounded map would grow forever.
      // Insertion order is oldest-first, and a rewritten entry keeps its slot,
      // so dropping the leading keys evicts the least recently touched session.
      setOwn(all, sessionId, snapshot);
      const keys = Object.keys(all);
      if (keys.length > MAX_STATE_SESSIONS) {
        for (const key of keys.slice(0, keys.length - MAX_STATE_SESSIONS)) delete all[key];
      }
      mkdirSync(dirname(stateFile), { recursive: true });
      const fd = openSync(tmp, 'wx', 0o600);
      try {
        writeSync(fd, `${JSON.stringify(all, null, 2)}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, stateFile);
      // Best effort: persist the directory entry, but do not make the caller
      // fail on platforms where opening a directory for fsync is unsupported.
      try {
        const dirFd = openSync(dirname(stateFile), 'r');
        try {
          fsyncSync(dirFd);
        } finally {
          closeSync(dirFd);
        }
      } catch {
        // Directory fsync is a durability enhancement, not a correctness gate.
      }
    } catch (error) {
      try {
        unlinkSync(tmp);
      } catch {
        // Already renamed, never created, or removed by another writer.
      }
      throw error;
    }
  }

  /** Restore the loaded set for one Agent. */
  async function restoreLoaded(state) {
    const session = state.agent?.session;
    const configuredDeferred = new Set(
      Object.entries(presetPolicy(policy, state.preset).tools)
        .filter(([, value]) => value === 'deferred')
        .map(([key]) => key),
    );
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
        // Header presence proves only "this tool rode along in that request",
        // never "tg_load_tools unlocked it": a tool configured `deferred` after
        // that request was sent as a resident one. Pin it instead of counting it
        // as loaded, so the mask keeps it exposed (prompt-cache safety) while
        // `loaded` stays an honest record of real unlocks.
        for (const tool of declared) {
          if (tool?.name === LOADER_TOOL) {
            state.loaderCommittedInSession = true;
          }
          if (configuredDeferred.has(tool?.name)) state.pinned.add(tool.name);
        }
        state.pinnedRestored = true;
        restoredByHeader = true;
      }
    }

    // The header is a snapshot of the last request: a tool loaded after it is
    // not there yet, so the event replay is unioned on top instead of skipped.
    // `restored` keeps its historic labels; `pinnedRestored` says whether the
    // header contributed pins (exposure) rather than unlocks.
    const replayed = await readLoadedFromSession(session, state.preset);
    if (state.disposed) return;
    if (replayed.readable) {
      for (const loadedName of replayed.loaded) state.loaded.add(loadedName);
      if (state.loaded.size > 0) {
        state.loaderCommittedInSession = true;
      }
      state.eventSource = replayed.source;
      state.restored = restoredByHeader ? 'header+events' : 'events';
      return;
    }
    if (restoredByHeader) {
      state.eventSource = 'none';
      state.restored = 'header';
      return;
    }

    const sessionId = typeof session?.id === 'string' ? session.id : '';
    if (sessionId.length > 0) {
      const stored = readLoadedStore()[sessionId];
      if (Array.isArray(stored)) {
        for (const loadedName of stored) {
          if (typeof loadedName === 'string') state.loaded.add(loadedName);
        }
        if (state.loaded.size > 0) {
          state.loaderCommittedInSession = true;
        }
        state.eventSource = 'store';
        state.restored = 'store';
        return;
      }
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
    return resolvePresetCapability(PRESET_CAPABILITIES, { presetId, modules });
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
   * Detect Agent own-layer tools dynamically:
   * - presetManaged from capability table
   * - newly added non-inherited tools via `tools.names(agent).restrictable` (fallback to preset-scope difference)
   * - same-name overrides via `scopeDefs` / global definition comparison (`unwrapOrigin` + top-level description)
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
      const inheritedDef = cached?.scopeDefs?.get(toolName) ?? definitionOf(tools, undefined, toolName);
      if (agentDef !== undefined && inheritedDef !== undefined) {
        const rawAgent = unwrapOrigin(agentDef);
        const rawInherited = unwrapOrigin(inheritedDef);
        const agentDesc = typeof agentDef?.description === 'string'
          ? agentDef.description
          : (typeof rawAgent?.description === 'string' ? rawAgent.description : '');
        const inheritedDesc = typeof inheritedDef?.description === 'string'
          ? inheritedDef.description
          : (typeof rawInherited?.description === 'string' ? rawInherited.description : '');
        if (agentDesc !== inheritedDesc || rawAgent?.execute !== rawInherited?.execute) {
          nextOwn.add(toolName);
        }
      }
    }
    if (reset) state.ownLayer = nextOwn;
  }

  /** Deferred tool names eligible for the on-demand catalog of one Agent. */
  function deferredForCatalogOf(state) {
    return (state.deferred ?? []).filter(
      toolName => !state.ownLayer.has(toolName) && !(state.presetManaged?.has(toolName) === true),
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
    if (pluginDisposed || state.disposed || state.initializing || state.mode !== 'governance' || state.skipped || state.deferred.length === 0) return '';
    const deferredForCatalog = deferredForCatalogOf(state);
    if (deferredForCatalog.length === 0) return '';
    // The text is frozen for as long as the deferred set is: a tools/change
    // refresh rewrites the scan snapshot, and re-rendering summaries from it
    // would re-emit the prompt section mid-session.
    const cached = warmOf(state.preset);
    const isPtc = state.view === 'ptc' || (state.view === 'unknown' && cached?.isPtc === true);
    const signature = `${isPtc ? 'ptc' : 'native'}\n${deferredForCatalog.join('\n')}`;
    if (state.catalog?.signature === signature) return state.catalog.text;
    // Summaries come from the seeded preset cache or the scan snapshot, never
    // from a live lookup: our own mask removes the definition, so reading it
    // live would make the catalog text flip on the next tools/change and break
    // the prompt-cache invariant.
    // The override table is captured when the Agent is attached: a live
    // session keeps its catalog text, so saving a summary cannot rewrite a
    // committed system-prompt section mid-session.
    const overrides = state.summaries ?? summaryState.entries;
    const summaries = {};
    for (const toolName of deferredForCatalog) {
      const description = cached?.toolMap?.get(toolName)?.description;
      const row = scanCache?.descriptions?.[toolName];
      const rawDesc = description ?? row ?? '';
      const summary = summaryFor(toolName, rawDesc, CATALOG_SUMMARIES, overrides);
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
   * Recompute and apply one Agent's mask. `restrict()` synchronously emits
   * `tools/change`; re-entrant calls are coalesced into one follow-up pass so
   * an install cannot be overwritten by the pass that triggered it.
   */
  function scheduleMaskRetry(state) {
    if (pluginDisposed || state.disposed || state.retryUsed) return;
    state.retryUsed = true;
    state.retryTimer = setTimeout(() => {
      state.retryTimer = undefined;
      if (pluginDisposed || state.disposed) return;
      applyAgent(state, true);
    }, 0);
    state.retryTimer.unref?.();
  }

  function applyAgent(state, force = false) {
    if (pluginDisposed || state === undefined || state.disposed || state.initializing) return false;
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
      } while (state.reapply && !state.disposed && !pluginDisposed && passes < 16);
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
    const pp = presetPolicy(policy, state.preset);
    const requestedMode = pp.mode;
    // `governance` needs the registry and restrict(); without restrict the
    // catalog and loader would advertise a fold that never happened.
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
    // Read the guidance of every visible tool while it is still resolvable:
    // once the new mask lands, the host renders those sections as empty text.
    captureGuidanceBeforeMask(state);
    try {
      if (mode === 'governance') {
        // `fork-only` (default) covers seeded forks; `all` covers every
        // delegated session. `preset-only` never asks.
        if (!shouldGovernAgent(state.agent, pp.subagents)) {
          skipped = true;
        } else {
          const cached = warmOf(state.preset);
          if (cached === undefined) {
            // The preset view is not ready. Keep the previous mask; replacing it
            // with an empty one here would expose every deferred tool.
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
            // What the preset registers: the cache plus this Agent's own view.
            // Deferred tools are absent from the view once masked, so the
            // union — not the view alone — answers "does this tool exist".
            const registered = new Set([...cached.presetNames, ...viewNames]);
            // When the host exposes `tools.names(agent).known` (unrestricted
            // registrations across the scope chain), trust it over sticky
            // `everVisible` so tools uninstalled mid-session drop out promptly
            // instead of lingering in `deferred` while masked by our own deny.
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
                // A tool confirmed absent from `tools.names(agent).known` is
                // uninstalled/stale, not upstream-hidden.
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
            for (const name of state.ownLayer) {
              deny.delete(name);
            }
            for (const name of [...deny]) {
              if (isConflictLoader(name)) deny.delete(name);
            }
            deferred = deferred.filter(name => !state.ownLayer.has(name) && !isConflictLoader(name));
            disabled = disabled.filter(name => !state.ownLayer.has(name) && !isConflictLoader(name));
          }
        }
      } else if (mode === 'preset-only' && existing !== undefined) {
        const cached = warmOf(state.preset);
        if (cached === undefined) {
          pending = true;
          warning = '预设视图尚未就绪，保留旧掩码';
        } else if (cached.isPtc || !cached.reliable) {
          warning = '该预设使用 PTC 根：无法枚举预设自带绑定，「仅自带工具」模式已降级为不裁剪';
        } else {
          // Same own-layer test as the governance branch: a name this Agent
          // sees that neither the unscoped view nor the preset scope provides.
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
            // Names the host resolves from the Agent's own scope stay visible
            // whatever this layer denies; listing them as blocked would report
            // a cut that never happened.
            exempt: state.ownLayer,
          });
          deny = sets.deny;
          kept = sets.kept;
        }
      }
    } catch (error) {
      warning = `mask computation failed: ${error?.message ?? error}`;
      // Fail closed: an unexpected computation error is not evidence that the
      // preset no longer hides anything. Keep the previous mask and signature.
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
        // `deferred` keeps every configured deferred name even after it is
        // loaded (only `deny` excludes loaded tools), so the withdrawal stays
        // byte-identical for the whole session: loading a tool must not put an
        // upstream `tool:*` section back into the prompt prefix.
        ? new Set([...disabled, ...deferred])
        : new Set();
    const signature = `${mode}|${skipped ? 'skipped' : 'active'}|${[...deny].sort().join(',')}`;
    if (!force && signature === state.signature) {
      // The deny set is unchanged, so the mask can stay. Metadata still has to
      // follow the policy: a loaded tool moved between deferred and resident
      // keeps the same deny set but changes the catalog and static sections.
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
      if (mode !== 'governance' || skipped || deferred.filter(item => !state.ownLayer.has(item) && !(state.presetManaged?.has(item) === true)).length === 0) {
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

    // Install first. If restrict() throws, the old mask stays in place and the
    // old signature is not advanced, so the next tools/change retries. A failed
    // restrict() emits no tools/change, so schedule one explicit retry as well.
    let nextDispose;
    if (deny.size > 0) {
      try {
        nextDispose = state.agent.ctx.tools.restrict({ deny: [...deny].sort() });
      } catch (error) {
        state.warning = `restrict failed: ${error?.message ?? error}`;
        logger(state.warning);
        scheduleMaskRetry(state);
        return false;
      }
      if (pluginDisposed || state.disposed) {
        try {
          nextDispose?.();
        } catch {
          // Teardown must not throw.
        }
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
    if (mode !== 'governance' || skipped || deferred.filter(item => !state.ownLayer.has(item) && !(state.presetManaged?.has(item) === true)).length === 0) {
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
    if (pluginDisposed || state.disposed) {
      disposeAgentState(state);
      return false;
    }
    syncAgentSurfaces(state);
    if (pluginDisposed || state.disposed) {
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
      try {
        state.disposeStepStart();
      } catch {
        // Disposal must not throw.
      }
      state.disposeStepStart = undefined;
    }
  }

  /** Flush scheduled slim shadow registration immediately. */
  function flushSlimShadows(state) {
    clearSlimSchedule(state);
    if (pluginDisposed || state?.initializing) return;
    applySlimShadowsOnce(state);
  }

  /** True when this Agent still has at least one non-exempt candidate configured for `slim`. */
  function hasPendingSlimCandidates(state) {
    if (state.mode !== 'governance' || state.skipped) return false;
    if (state.presetCapability?.denySlimAll === true) return false;
    const pp = presetPolicy(policy, state.preset);
    for (const [toolName, toolState] of Object.entries(pp.tools ?? {})) {
      if (toolState !== 'slim') continue;
      if (toolName === RESERVED_TOOL || toolName === LOADER_TOOL || isConflictLoader(toolName)) continue;
      if (state.ownLayer.has(toolName) || state.presetManaged?.has(toolName) === true) continue;
      return true;
    }
    return false;
  }

  /**
   * Defer `slim` shadow installation across a short quiet window after
   * `tools/change`, with `step/start` and first `system-prompt/assemble` as
   * deterministic fallbacks so self-managed presets register first without races.
   */
  function scheduleSlimShadows(state) {
    if (pluginDisposed || state === undefined || state.slimApplied || state.disposed || state.initializing) return;
    if (state.signature === '') return;
    if (!hasPendingSlimCandidates(state)) {
      clearSlimSchedule(state);
      state.slimApplied = true;
      return;
    }
    if (state.disposeStepStart === undefined && typeof state.agent?.ctx?.on === 'function') {
      try {
        const off = state.agent.ctx.on('step/start', payload => {
          if (pluginDisposed || state.disposed) return;
          const targetId = payload?.agent?.id ?? payload?.id;
          if (targetId !== undefined && targetId !== state.agent.id) return;
          flushSlimShadows(state);
        });
        if (typeof off === 'function') state.disposeStepStart = off;
      } catch {
        // Older hosts without step/start still use the quiet-window timer and assemble hook.
      }
    }
    const now = Date.now();
    if (state.slimWaitStartedAt === undefined) state.slimWaitStartedAt = now;
    const elapsed = now - state.slimWaitStartedAt;
    const remainingMax = Math.max(0, SLIM_MAX_WAIT_MS - elapsed);
    const delay = Math.min(SLIM_QUIET_WINDOW_MS, remainingMax);
    if (state.slimTimer !== undefined) clearTimeout(state.slimTimer);
    state.slimTimer = setTimeout(() => {
      if (pluginDisposed || state.disposed) return;
      flushSlimShadows(state);
    }, delay);
    state.slimTimer.unref?.();
  }

  /**
   * Install Agent-scoped shadow copies for `slim` resident tools once per
   * attachment (or preset switch), freezing them for the life of the session
   * to protect Prompt Cache prefixes. Missing or stale entries fail-safe back
   * to original text.
   */
  function applySlimShadowsOnce(state) {
    if (pluginDisposed || state.slimApplied || state.disposed || state.initializing) return;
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
    const pp = presetPolicy(policy, state.preset);
    const upstreamSet = new Set([...(state.upstreamHidden ?? []), ...(state.upstream ?? [])]);
    for (const [name, toolState] of Object.entries(pp.tools ?? {})) {
      if (pluginDisposed || state.disposed) break;
      if (toolState !== 'slim') continue;
      if (name === RESERVED_TOOL || name === LOADER_TOOL || isConflictLoader(name)) continue;
      if (state.ownLayer.has(name) || state.presetManaged?.has(name) === true || upstreamSet.has(name)) continue;
      const inheritedDef = definitionOf(tools, undefined, name) ?? cached?.scopeDefs?.get(name);
      const def = inheritedDef ?? definitionOf(tools, state.agent, name);
      if (def === undefined) continue;
      if (hasDynamicDescription(def)) continue;
      const raw = unwrapOrigin(def);
      const origDesc = typeof raw?.description === 'string'
        ? raw.description
        : (typeof def.description === 'string' ? def.description : '');
      const entry = Object.hasOwn(slimState.entries, name) ? slimState.entries[name] : undefined;
      const status = slimEntryStatus(entry, hashSourceDescription(origDesc));
      if (status !== 'ready') {
        const msg = status === 'stale'
          ? `精简常驻工具 "${name}" 原文已变更，已安全回退为原始完整描述`
          : `精简常驻工具 "${name}" 缺少精简文案，已安全回退为原始完整描述`;
        state.slimStaleWarnings.push(msg);
        continue;
      }
      try {
        const copy = copySlimDefinition(def, entry.description);
        state.shadowedNames.add(name);
        const off = agentTools.register(copy);
        if (pluginDisposed || state.disposed) {
          state.shadowedNames.delete(name);
          try {
            if (typeof off === 'function') off();
          } catch {
            // Teardown must not throw.
          }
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

  /** Dispose all slim shadow registrations installed for one Agent. */
  function clearSlimShadows(state) {
    clearSlimSchedule(state);
    const disposers = state.shadowDisposers ?? [];
    state.shadowDisposers = [];
    for (const dispose of disposers) {
      try {
        dispose?.();
      } catch {
        // Disposal of one shadow must not block the others.
      }
    }
    state.shadowedNames?.clear?.();
    state.slimApplied = false;
    state.slimStaleWarnings = [];
  }

  /** Create the per-Agent state, prompt section, and mask. */
  async function attachAgent(created) {
    if (pluginDisposed) return;
    const agent = created?.agent;
    if (agent === undefined || agentStates.has(agent.id) || attachingAgents.has(agent.id)) return;
    let state;
    attachingAgents.add(agent.id);
    try {
      // Cold start may have read the file while it was unreadable. Re-check on
      // every new Agent so a later permission repair is adopted without waiting
      // for a panel or write request. An unreadable file still keeps the last
      // known policy (empty on a true cold start) and installs no mask.
      refreshPolicyIfNeeded();
      if (pluginDisposed || agentStates.has(agent.id)) return;
      let presetId = 'standard';
      try {
        presetId = agentPresets?.composedPreset?.(agent.ctx) ?? 'standard';
      } catch {
        presetId = 'standard';
      }
      state = {
        agent,
        preset: presetId,
        mode: 'passthrough',
        skipped: false,
        loaded: new Set(),
        // Deferred tools the last request header already carried. Kept out of
        // `loaded` (header presence is not an unlock) and out of `deny` (the
        // session must not lose a tool mid-flight).
        pinned: new Set(),
        deny: new Set(),
        // Every name this Agent has been seen offering. Our own mask removes a
        // deferred tool from the live view, so "was ever visible" — not the
        // current view — answers "does this preset really provide it".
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
        // Frozen at attach time: editing the summary table affects sessions
        // opened later, never this Agent's already-committed prompt section.
        summaries: { ...summaryState.entries },
        clusterHints: { ...summaryState.clusters },
        withdrawnSectionTexts: new Map(),
        guidanceSources: new Map(),
        // Names in this Agent's view that neither the global nor the preset scope provides:
        // own-layer registrations `restrict()` cannot hide.
        ownLayer: new Set(),
        presetManaged: new Set(),
        presetCapability: undefined,
        // Names shadowed in this Agent's own layer for `slim` resident descriptions.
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
      // The Agent's own unrestricted view is the authoritative preset view: it
      // works even when the preset scope cannot be re-leased for a running
      // Agent. Merge it into the cache before any mask exists.
      seedWarmFromAgent(presetId, agent);
    } finally {
      attachingAgents.delete(agent.id);
    }
    // agent/created is awaited by the host, so the preset view is ready before
    // the first step declares its tools (no first-request leak).
    if (canPresets) await ensureWarm(state.preset).catch(() => {});
    if (pluginDisposed || state.disposed) return;
    try {
      await restoreLoaded(state);
    } catch (error) {
      logger(`loaded-set restore failed: ${error?.message ?? error}`);
    }
    if (pluginDisposed || state.disposed) return;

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
            if (pluginDisposed || state.disposed) return '';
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
        if (pluginDisposed || state.disposed) return;
        const targetId = payload?.agent?.id ?? payload?.id;
        if (targetId !== undefined && targetId !== agent.id) return;
        if (!state.maskPending && state.disposeLoader !== undefined) {
          state.loaderCommittedInSession = true;
        }
      });
      if (typeof offStep === 'function') state.disposeLoaderStep = offStep;
    } catch {
      // Hosts without step/start still mark commitment on system-prompt/assemble.
    }

    try {
      const off = agentCtx.on?.('system-prompt/assemble', async (assembly, _context, next) => {
        if (pluginDisposed || state.disposed) return next();
        const targetId = _context?.agent?.id ?? assembly?.agent?.id;
        if (targetId !== undefined && targetId !== agent.id) return next();
        if (!pluginDisposed && !state.disposed && !state.maskPending && state.disposeLoader !== undefined) {
          state.loaderCommittedInSession = true;
        }
        if (!pluginDisposed && !state.disposed && !state.slimApplied) flushSlimShadows(state);
        const useInHistory = !pluginDisposed && !state.disposed && await resolveInHistorySystemPrompt(state, _context);
        if (useInHistory && state.loaded.size > 0 && state.hiddenSections?.size > 0) {
          for (const section of sectionsForTools(state.loaded)) {
            if (state.hiddenSections.has(section) && !state.deliveredSections.has(section)) state.releasedSections.add(section);
          }
          for (const [section, source] of state.guidanceSources ?? []) {
            if (state.loaded.has(source) && state.hiddenSections.has(section) && !state.deliveredSections.has(section)) state.releasedSections.add(section);
          }
        }
        const result = await next();
        try {
          if (pluginDisposed || state.disposed) return result;
          let finalResult = result;
          const hidden = state.hiddenSections;
          if (hidden !== undefined && hidden.size > 0 && Array.isArray(result?.sections)) {
            // Assembly admission is incremental: dropping a section from the
            // returned list leaves its committed instructions in place. An empty
            // text is the documented withdrawal signal, and it keeps the section
            // name so a later switch back to resident can replace it again.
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
        } catch {
          return result;
        }
      });
      if (typeof off === 'function') state.disposeAssemble = off;
    } catch (error) {
      logger(`assemble listener registration failed: ${error?.message ?? error}`);
    }

    if (pluginDisposed || state.disposed) {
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
          if (pluginDisposed || state.disposed) return;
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
      try {
        dispose?.();
      } catch {
        // Disposal of one surface must not block the others.
      }
    }
  }

  /** Drop one Agent's registrations. */
  function detachAgent(disposed) {
    const agent = disposed?.agent;
    const state = agent === undefined ? undefined : agentStates.get(agent.id);
    if (state === undefined) return;
    disposeAgentState(state);
    agentStates.delete(agent.id);
  }

  /** Reattach Agents whose preset changed after creation. */
  function onPresetSelected(sessionId, presetId) {
    if (pluginDisposed) return;
    try {
      const list = agents?.list?.() ?? [];
      const agent = list.find(item => String(item?.session?.id) === String(sessionId));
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
        state.loaderCommittedInSession = false;
        state.withdrawnSectionTexts.clear();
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
            if (pluginDisposed || state.disposed) return;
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
    if (pluginDisposed) return;
    try {
      // A plugin loaded into a running host sees agents created before it was
      // applied; adopt them here because no agent/created fires for them.
      for (const agent of agents?.list?.() ?? []) {
        if (pluginDisposed) return;
        if (agent?.id !== undefined && !agentStates.has(agent.id) && !attachingAgents.has(agent.id)) {
          attachAgent({ agent }).catch(error => logger(`agent adoption failed: ${error?.message ?? error}`));
        }
      }
      for (const state of agentStates.values()) {
        if (pluginDisposed) return;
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
    if (pluginDisposed) return;
    // Every preset the Agents already use has just been re-seeded from their
    // live views above; only presets with no cache yet still need a lease.
    // Re-leasing all of them on every tools/change (one per registration,
    // including our own loader) cost a scope acquisition per event for no
    // new information.
    const missing = new Set([...agentStates.values()].filter(state => !state.disposed).map(state => state.preset).filter(id => !warm.has(id)));
    if (missing.size > 0) {
      for (const id of missing) {
        ensureWarm(id).catch(error => logger(`preset warm failed: ${error?.message ?? error}`));
      }
    } else if (warm.size === 0 && policyState.exists === true) {
      void refreshAllWarm();
    }
  }

  // ── loader tool ────────────────────────────────────────────────────────────
  // The loader lives in the governed Agent's own scope, never in the global
  // one: a preset left at `passthrough` must keep a tool set byte-identical to
  // a plugin-free install (§2.3, A4), even while another preset is governed.
  function loaderWanted() {
    return Object.values(policy.presets ?? {}).some(preset => preset?.mode === 'governance');
  }

  /**
   * Read an Agent's live visible tool names and report whether visibility can
   * be verified against the host. Older PTC hosts without `tools.visible()`
   * return only `[run_code]` from `tools.getAll()`, so verification is skipped
   * there to avoid false rollbacks.
   */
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
      agentState: agent => (pluginDisposed ? undefined : agentStates.get(agent.id)),
      applyAgent: state => applyAgent(state),
      environment: state => {
        const global = globalNames() ?? new Set();
        const cached = warmOf(state.preset);
        const base = cached?.reliable === true ? cached.presetNames : global;
        // Reachable set: what the Agent can see now, what is folded and
        // loadable, and what an earlier load unlocked (provided it is still
        // exposed when live visibility is verifiable). A name in the cached
        // preset view but absent from all three must not be advertised as
        // loadable — loading it would change nothing.
        const liveView = readLiveVisible(state);
        const visible = liveView.visible;
        const loadable = new Set(
          state.deferred.filter(
            item => !state.ownLayer.has(item)
              && !(state.presetManaged?.has(item) === true)
              && !isConflictLoader(item),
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
        if (pluginDisposed || state.disposed) return targets;
        const liveView = readLiveVisible(state);
        if (!liveView.verifiable) return [];
        return targets.filter(name => !liveView.visible.has(name));
      },
      record: state => {
        if (pluginDisposed || isSubagent(state.agent)) return;
        // An empty id would collide every Agent into one `""` entry.
        const sessionId = typeof state.agent?.session?.id === 'string' ? state.agent.session.id : '';
        if (sessionId.length === 0) return;
        writeLoadedStore(sessionId, state.loaded);
      },
      collectGuidance: async (state, targets) => {
        const out = [];
        // Candidate sections come from the registry-derived map, not only from
        // `sectionsForTools`: a tool may declare a shared `guidance.section`
        // (for example `tool:search`) that the name-based derivation cannot
        // know. Match the captured sections whose contributing tool is in this
        // batch; the static group table still covers sections no registration
        // described (MCP servers, static groups).
        const wanted = sectionsForTools(targets);
        const targetSet = new Set(targets);
        for (const [section, source] of state.guidanceSources ?? []) {
          if (targetSet.has(source) && !wanted.includes(section)) wanted.push(section);
        }
        const useInHistory = await resolveInHistorySystemPrompt(state);
        for (const section of wanted) {
          if (!state.hiddenSections?.has(section)) continue;
          if (state.deliveredSections.has(section) || state.releasedSections.has(section)) continue;
          if (useInHistory) {
            // Route supports in-history system prompt updates: release the
            // section so the next system-prompt/assemble appends it at system
            // role without breaking the leading cache or risking tool-result
            // pruning/compaction loss.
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

  /** Align loader registration after mask updates. */
  function syncAgentSurfaces(state) {
    state.maskPending = false;
    syncAgentLoader(state);
  }

  /** Keep one Agent's loader registration in step with its governed mode. */
  function syncAgentLoader(state) {
    if (pluginDisposed || !canRegister || state.syncingLoader || state.disposed || state.initializing) return;
    const agentTools = state.agent?.ctx?.tools;
    if (agentTools === undefined || typeof agentTools.register !== 'function') return;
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
        if (pluginDisposed || state.disposed) return;
        state.loaderPtc = isPtc;
        const off = agentTools.register(buildLoader({ ptc: isPtc }));
        if (pluginDisposed || state.disposed) {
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

  // ── environment scan ───────────────────────────────────────────────────────
  async function runScan() {
    if (!canScan) {
      throw new Error('tool registry unavailable; environment scan impossible');
    }
    // The scan must see the preset-scope tools, not just the unscoped layer:
    // most deployments register there. Waiting here also keeps the KPI and the
    // recommended-baseline thresholds from reading a half-filled cache.
    if (canPresets) await refreshAllWarm();
    const definitions = definitionsIn(tools, undefined);
    const globalRows = describeTools(definitions).tools;
    const history = await scanHistory({ root: sessionsRoot, limit: config?.sessionsLimit ?? DEFAULT_SESSION_LIMIT });
    const byName = new Map();
    for (const row of globalRows) byName.set(row.name, row);
    // Most deployments register tools in the preset scope, not globally.
    for (const cached of warm.values()) {
      for (const [name, row] of cached.toolMap ?? []) if (!byName.has(name)) byName.set(name, row);
    }
    const rows = [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
    const names = new Set(rows.map(row => row.name));
    const descriptions = {};
    for (const row of rows) setOwn(descriptions, row.name, row.description);
    const frequency = {};
    for (const [toolName, row] of Object.entries(history.tools ?? {})) setOwn(frequency, toolName, row);
    scanCache = {
      at: new Date().toISOString(), tools: rows, names, descriptions, history, frequency,
    };
    return scanCache;
  }

  function ensureScan(force = false) {
    if (scanCache !== undefined && !force) return Promise.resolve(scanCache);
    if (scanRun !== undefined) return scanRun;
    scanRun = runScan().finally(() => {
      scanRun = undefined;
    });
    return scanRun;
  }

  // ── state snapshot for the Web UI ──────────────────────────────────────────
  async function presetList() {
    // The service is injected as required, but a host without declarative
    // presets must not turn `list()` into a runtime TypeError.
    if (!canPresets) return [];
    try {
      const list = await agentPresets.list();
      return list.map(preset => ({ id: preset.id, name: preset.name ?? preset.id, broken: preset.broken === true, order: preset.order ?? 0 }));
    } catch (error) {
      addDegraded(`preset list failed: ${error?.message ?? error}`);
      return [];
    }
  }

  function agentsOfPreset(presetId) {
    const out = [];
    for (const state of agentStates.values()) {
      if (state.preset === presetId) out.push(state);
    }
    return out;
  }

  /**
   * State for a profile that has never been initialized: no scan, no warm
   * cache, no per-preset rows. Building the full snapshot here would scan the
   * session history on the first settings-page open, which is exactly the cost
   * the wizard exists to make explicit (§2.7.1 item 10).
   */
  async function uninitializedSnapshot() {
    const presets = await presetList();
    return {
      ok: true,
      generatedAt: new Date().toISOString(),
      profile: { name: profileContext?.name ?? null, dir: profileContext?.dir ?? null, policyPath: policyFile },
      config: { schemaVersion: policy.schemaVersion, updatedAt: null, exists: false, corrupt: false, readable: true },
      policy,
      stalePresets: [],
      activeAgents: 0,
      activeMainAgents: 0,
      activeSubagents: 0,
      presets: presets.map(preset => {
        const cap = capabilityForPreset(preset.id);
        const presetManaged = [...cap.managedTools].sort();
        return {
          id: preset.id,
          name: preset.name,
          broken: preset.broken,
          configured: false,
          stalePreset: false,
          mode: 'passthrough',
          subagents: 'fork-only',
          keep: [],
          keepPrefixes: [],
          presetOwn: [],
          presetManaged,
          recommendPassthrough: cap.recommendPassthrough === true,
          catalogReachable: true,
          presetUnsupported: false,
          view: 'unknown',
          activeAgents: 0,
          activeMainAgents: 0,
          activeSubagents: 0,
          tools: [],
          rows: [],
          catalog: { text: '', chars: 0, tokens: 0 },
          metrics: {
            toolCount: 0,
            totalChars: 0,
            residentChars: 0,
            deferredChars: 0,
            disabledChars: 0,
            upstreamChars: 0,
            catalogChars: 0,
            totalTokens: 0,
            residentTokens: 0,
            slimSavedTokens: 0,
            deferredTokens: 0,
            disabledTokens: 0,
            upstreamTokens: 0,
            catalogTokens: 0,
            netSaving: 0,
          },
          warnings: [],
        };
      }),
      scan: { scanned: false, at: null, available: false, sessions: 0, files: 0, failures: 0, toolCount: 0, totalChars: 0, totalTokens: 0 },
      warnings: [...degraded, ...policyState.warnings],
      capabilities: {
        scan: canScan,
        restrict: canRestrict,
        register: canRegister,
        presets: canPresets,
        agents: canAgents,
        prompt: promptService !== undefined,
        web: service(ctx, 'webServer') !== undefined,
      },
    };
  }

  /**
   * Compute the Preset-level upstream-managed tool set from the complete
   * preset scope plus governed *main* Agents' `upstreamHidden` intersection.
   * Subagents are excluded because their `toolFilter` is a subagent capability
   * restriction rather than a preset-wide upstream gate.
   */
  function presetUpstreamSet(cached, liveGlobal, active) {
    const upstream = new Set();
    if (cached?.reliable === true && cached?.scopeComplete === true && cached.scopeNames !== undefined) {
      for (const name of liveGlobal) {
        if (!cached.scopeNames.has(name)) upstream.add(name);
      }
    }
    const governedMain = active.filter(
      state => !isSubagent(state.agent) && state.mode === 'governance' && !state.skipped && state.signature !== '',
    );
    if (governedMain.length > 0) {
      const sets = governedMain.map(state => new Set(state.upstreamHidden ?? state.upstream ?? []));
      for (const name of sets[0]) {
        if (sets.every(set => set.has(name))) upstream.add(name);
      }
    }
    return upstream;
  }

  async function snapshot() {
    refreshPolicyIfNeeded();
    // Only a missing file is "uninitialized": a corrupt or newer-schema file
    // still exists, and its zero-intervention warnings must stay visible.
    if (policyState.exists !== true && scanCache === undefined) return uninitializedSnapshot();
    const presets = await presetList();
    let scan;
    try {
      scan = await ensureScan();
    } catch (error) {
      scan = { at: new Date().toISOString(), tools: [], names: new Set(), descriptions: {}, history: { available: false, sessions: 0, files: 0, failures: 0, tools: {} }, frequency: {} };
      addDegraded(`environment scan failed: ${error?.message ?? error}`);
    }
    const global = scan.names;
    const liveGlobal = globalNames() ?? global;
    const configuredIds = Object.keys(policy.presets ?? {});
    const registryIds = new Set(presets.map(preset => preset.id));
    // A configured preset that the registry no longer lists is preset-level
    // stale: it must not take part in any mask and stays visible only so the
    // panel can offer to remove it (§2.7, C7).
    const stalePresets = configuredIds.filter(presetId => !registryIds.has(presetId));
    const presetIds = [...new Set([
      ...presets.map(preset => preset.id),
      ...configuredIds,
      // A live Agent whose preset disappeared from the registry must still be
      // represented, or the top-level counts would exceed the per-preset sums.
      ...[...agentStates.values()].map(state => state.preset),
    ])];
    if (!presetIds.includes('standard')) presetIds.unshift('standard');

    const entries = [];
    const pluginMap = await collectPluginToolMap(ctx, agentPresets, pluginSourceCache);
    for (const presetId of presetIds) {
      const known = presets.find(preset => preset.id === presetId);
      const pp = presetPolicy(policy, presetId);
      // The panel is a read surface: make the preset view ready before
      // deciding existence, or a cold cache reports every scoped tool stale.
      if (canPresets) await ensureWarm(presetId).catch(() => {});
      const cached = warm.get(presetId);
      const active = agentsOfPreset(presetId);
      const mainActive = active.filter(state => !isSubagent(state.agent));
      const subActive = active.filter(state => isSubagent(state.agent));
      // Whether any live Agent is actually masked under this preset's
      // `subagents` scope; with no Agent at all the row reflects the
      // configured state and stays "active" (§2.7.1 item 12).
      const scopeGoverns = active.length === 0
        || active.some(state => shouldGovernAgent(state.agent, pp.subagents));
      const cap = capabilityForPreset(presetId, active[0]?.agent?.ctx);
      const exempt = new Set([
        ...cap.managedTools,
        ...active.flatMap(state => [...(state.ownLayer ?? [])]),
      ]);
      const activeVisible = new Set();
      // Only an Agent's own-layer registrations are exempt from restrict();
      // "absent from the unscoped view" is the normal state of a preset-scope
      // tool and must not be rendered as ungovernable.
      const provided = cached?.reliable === true && cached.scopeComplete === true
        ? new Set([...liveGlobal, ...cached.scopeNames])
        : undefined;
      for (const state of active) {
        try {
          const view = namesOf(definitionsIn(tools, state.agent));
          for (const item of view) {
            activeVisible.add(item);
            if (provided !== undefined && !provided.has(item)) exempt.add(item);
          }
        } catch {
          // A disposed Agent contributes nothing.
        }
      }
      // An own-layer tool cannot be hidden by `restrict()`, so a configured
      // `deferred` / `disabled` for it is a no-op the runtime never applies.
      // Keep it out of the counted fold and the catalog instead of reporting
      // a fold that does not exist (M3).
      const knownNames = knownNamesFor(presetId);
      const configured = new Set(Object.keys(pp.tools));
      const candidate = new Set([...liveGlobal, ...(cached?.presetNames ?? []), ...configured]);
      // Upstream disclosure is a property of the preset view, not of the
      // user's configuration: a tool the global view lists but the preset
      // scope does not is withheld by an upstream Agent-gated registry
      // (univer's `skill-gate`, plan-mode, document tools). For Agent-level
      // gates, intersect `upstreamHidden` across governed *main* Agents only:
      // subagents carry their own `toolFilter` capability restrictions (e.g.
      // read-only subagents without `browser_*`), which must not pollute the
      // Preset into 「自管」, and reading `upstreamHidden` directly keeps
      // unconfigured (`resident`) and configured (`deferred`/`slim`) rows
      // consistent.
      const upstream = presetUpstreamSet(cached, liveGlobal, active);
      const stale = new Set(active.flatMap(state => [...state.stale]));
      const presetOwnSet = new Set([...(cached?.scopeNames ?? cached?.own ?? [])].filter(item => !liveGlobal.has(item)));
      const rows = [];
      for (const toolName of candidate) {
        if (toolName === LOADER_TOOL) continue;
        const state = pp.tools[toolName] ?? 'resident';
        const row = scan.tools.find(item => item.name === toolName);
        const freq = scan.frequency !== undefined && Object.hasOwn(scan.frequency, toolName) ? scan.frequency[toolName] : undefined;
        const callSessions = freq === undefined ? null : sessionCount(freq.callSessions);
        const offeredSessions = freq === undefined ? null : Math.max(sessionCount(freq.visibleSessions), callSessions);
        const description = cached?.toolMap?.get(toolName)?.description ?? scan.descriptions?.[toolName] ?? '';
        // Existence must come from the preset cache, not the current Agent
        // view: a preset-scope tool is absent from `liveGlobal`, so the old
        // `liveGlobal.has` test reported its fold as never effective.
        const isConflictLoaderTool = isConflictLoader(toolName);
        const deferredActive = pp.mode === 'governance' && state === 'deferred' && !upstream.has(toolName) && knownNames.has(toolName) && scopeGoverns && !exempt.has(toolName) && !isConflictLoaderTool;
        const effectiveState = (exempt.has(toolName) || isConflictLoaderTool) && state !== 'resident' ? 'resident' : state;
        const liveDef = definitionOf(tools, undefined, toolName) ?? cached?.scopeDefs?.get(toolName);
        const elig = slimEligibilityOf(toolName, {
          exempt: exempt.has(toolName) || cap.denySlimAll === true,
          upstream: upstream.has(toolName),
          conflictLoader: isConflictLoaderTool,
          definition: liveDef,
        });
        const origDesc = typeof description === 'string' && description.length > 0
          ? description
          : originalDescriptionOf(toolName, presetId);
        const descChars = codePointLength(origDesc);
        const descTokens = estimateTokens(origDesc);
        const slimEntry = Object.hasOwn(slimState.entries, toolName) ? slimState.entries[toolName] : undefined;
        const slimStatus = slimEntryStatus(slimEntry, hashSourceDescription(origDesc));
        const slimChars = slimStatus === 'ready' ? codePointLength(slimEntry.description) : null;
        const slimSavedChars = slimStatus === 'ready' ? Math.max(0, descChars - slimChars) : 0;
        const slimTokens = slimStatus === 'ready' ? estimateTokens(slimEntry.description) : null;
        const slimSavedTokens = slimStatus === 'ready' ? descTokens - slimTokens : 0;
        const rowTokens = typeof row?.tokens === 'number' ? row.tokens : estimateTokens(row?.chars ?? 0);
        const isPresetManaged = cap.managedTools.has(toolName);
        const isExempt = exempt.has(toolName);
        const isStale = stale.has(toolName) || (!knownNames.has(toolName) && cached?.scopeComplete !== false);
        const source = resolveToolSource({
          name: toolName,
          presetId,
          isPresetOwn: presetOwnSet.has(toolName),
          exempt: isExempt,
          presetManaged: isPresetManaged,
          upstream: upstream.has(toolName),
          stale: isStale,
          pluginMap,
        });
        const exemptReason = isPresetManaged
          ? (cap.reason || '预设自管，实际常驻')
          : (isExempt ? '注册在 Agent 自有层，不受本插件治理' : null);
        rows.push({
          name: toolName,
          chars: row?.chars ?? 0,
          tokens: rowTokens,
          description: origDesc,
          descriptionChars: descChars,
          descriptionTokens: descTokens,
          source,
          // The configured state stays visible in `configured`/the draft; the
          // reported `state` is the one the runtime actually applies.
          state: effectiveState,
          ...((isExempt || isConflictLoaderTool) && state !== 'resident' ? { configuredState: state } : {}),
          // Factory text (shipped table, then deterministic rules) so the
          // panel can show what a cleared override falls back to. The local
          // override table is applied later, at catalog render time.
          summary: summaryFor(toolName, description, CATALOG_SUMMARIES, undefined),
          reserved: toolName === RESERVED_TOOL,
          exempt: isExempt,
          conflictLoader: isConflictLoaderTool,
          presetManaged: isPresetManaged,
          exemptReason,
          upstream: upstream.has(toolName),
          stale: isStale,
          configured: configured.has(toolName),
          slimEligible: elig.eligible,
          slimIneligibleReason: elig.reason,
          slimStatus,
          slimChars,
          slimSavedChars,
          slimTokens,
          slimSavedTokens,
          // `active` is the fold being effective in this preset; `loaded` is
          // the session having unlocked the tool. The panel badge needs the
          // latter — a loaded deferred tool is still folded for new sessions.
          active: deferredActive,
          loaded: active.some(item => item.loaded.has(toolName)),
          visibleSessions: offeredSessions,
          callSessions,
          rate: offeredSessions !== null && offeredSessions > 0 ? callSessions / offeredSessions : null,
        });
      }
      const clusters = clustersWithFrequency(rows.map(row => row.name), scan.frequency).map(cluster => ({
        ...cluster,
        hint: clusterHintOf(cluster.id),
        tools: cluster.tools.map(item => {
          const row = rows.find(entry => entry.name === item.name);
          return {
            ...item,
            state: row?.state ?? 'resident',
            ...(row?.configuredState !== undefined ? { configuredState: row.configuredState } : {}),
            reserved: row?.reserved ?? false,
            exempt: row?.exempt ?? false,
            conflictLoader: row?.conflictLoader ?? false,
            presetManaged: row?.presetManaged ?? false,
            exemptReason: row?.exemptReason ?? null,
            upstream: row?.upstream ?? false,
            stale: row?.stale ?? false,
            chars: row?.chars ?? 0,
            tokens: row?.tokens ?? 0,
            configured: row?.configured ?? false,
            active: row?.active ?? false,
            loaded: row?.loaded ?? false,
            slimEligible: row?.slimEligible ?? false,
            slimStatus: row?.slimStatus ?? 'missing',
          };
        }),
      }));
      // Upstream-managed rows are not resident: they enter the request only
      // after their own gate opens. Counting them as resident inflated the
      // resident footprint and understated the saving.
      const slimRows = rows.filter(row => row.state === 'slim' && !row.upstream && row.slimStatus === 'ready');
      const slimSavedCharsTotal = slimRows.reduce((sum, row) => sum + row.slimSavedChars, 0);
      const residentChars = rows
        .filter(row => (row.state === 'resident' || row.state === 'slim') && !row.upstream)
        .reduce((sum, row) => sum + Math.max(0, row.chars - (row.state === 'slim' && row.slimStatus === 'ready' ? row.slimSavedChars : 0)), 0);
      const deferredChars = rows.filter(row => row.state === 'deferred' && !row.upstream).reduce((sum, row) => sum + row.chars, 0);
      const disabledChars = rows.filter(row => row.state === 'disabled').reduce((sum, row) => sum + row.chars, 0);
      const upstreamChars = rows.filter(row => row.upstream && row.state !== 'disabled').reduce((sum, row) => sum + row.chars, 0);
      const totalChars = rows.reduce((sum, row) => sum + row.chars, 0);
      const slimSavedTokensTotal = slimRows.reduce((sum, row) => sum + Math.max(0, row.slimSavedTokens), 0);
      const residentTokens = rows
        .filter(row => (row.state === 'resident' || row.state === 'slim') && !row.upstream)
        .reduce((sum, row) => sum + Math.max(0, row.tokens - (row.state === 'slim' && row.slimStatus === 'ready' ? row.slimSavedTokens : 0)), 0);
      const deferredTokens = rows.filter(row => row.state === 'deferred' && !row.upstream).reduce((sum, row) => sum + row.tokens, 0);
      const disabledTokens = rows.filter(row => row.state === 'disabled').reduce((sum, row) => sum + row.tokens, 0);
      const upstreamTokens = rows.filter(row => row.upstream && row.state !== 'disabled').reduce((sum, row) => sum + row.tokens, 0);
      const totalTokens = residentTokens + slimSavedTokensTotal + deferredTokens + disabledTokens + upstreamTokens;
      // The preview is what a session started now would read: the deferred set
      // of this preset, the saved summaries (not the unsaved drafts), and the
      // same description fallback catalogFor() uses. Running sessions keep the
      // table they were attached with, so this can differ from a live prompt.
      const isPtcPreset = active[0]?.view === 'ptc' || cached?.isPtc === true;
      const deferredPreviewRows = rows.filter(row => row.state === 'deferred' && !row.upstream && !row.stale);
      const catalog = pp.mode === 'governance'
        ? catalogText({
            clusters: buildClusters(deferredPreviewRows.map(row => row.name)).map(cluster => ({ ...cluster })),
            summaries: Object.fromEntries(rows.filter(row => row.state === 'deferred').map(row => {
              const description = cached?.toolMap?.get(row.name)?.description ?? scan.descriptions?.[row.name] ?? '';
              return [row.name, summaryFor(row.name, description, CATALOG_SUMMARIES, summaryState.entries)];
            }).filter(entry => entry[1].length > 0)),
            clusterHints: summaryState.clusters,
            ptc: isPtcPreset,
          })
        : '';
      const isStalePreset = !registryIds.has(presetId) && configuredIds.includes(presetId);
      const conflicts = isStalePreset ? [] : conflictsOf(visibleToolsForConflicts(cached, liveGlobal, activeVisible, upstream));
      const presetManaged = [...cap.managedTools].sort();
      const catalogWarnings = pp.mode === 'governance'
        ? [...new Set(active.filter(state => state.mode === 'governance' && !state.skipped && catalogFor(state).length > 0).map(state => state.catalogMissingWarning).filter(Boolean))]
        : [];
      const recommendPassthrough = cap.recommendPassthrough === true || conflicts.length > 0;
      const catalogReachable = catalogWarnings.length === 0;
      entries.push({
        id: presetId,
        name: known?.name ?? presetId,
        broken: known?.broken ?? false,
        configured: configuredIds.includes(presetId),
        stalePreset: isStalePreset,
        mode: pp.mode,
        subagents: pp.subagents,
        keep: pp.keep,
        keepPrefixes: pp.keepPrefixes,
        // `own` and `scan.names` overlap by construction; the preset-scope view
        // is the authority for what this preset provides.
        presetOwn: [...(cached?.scopeNames ?? cached?.own ?? [])].filter(item => !liveGlobal.has(item)).sort(),
        presetManaged,
        recommendPassthrough,
        catalogReachable,
        presetUnsupported: cached !== undefined && (cached.isPtc || !cached.reliable),
        view: active[0]?.view ?? (cached === undefined ? 'unknown' : cached.isPtc ? 'ptc' : cached.reliable ? 'native' : 'ptc'),
        activeAgents: active.length,
        activeMainAgents: mainActive.length,
        activeSubagents: subActive.length,
        tools: clusters,
        rows,
        catalog: { text: catalog, chars: codePointLength(catalog), tokens: estimateTokens(catalog) },
        metrics: {
          toolCount: rows.length,
          totalChars,
          residentChars,
          slimCount: slimRows.length,
          slimSavedChars: slimSavedCharsTotal,
          deferredChars,
          disabledChars,
          upstreamChars,
          catalogChars: codePointLength(catalog),
          totalTokens,
          residentTokens,
          slimSavedTokens: slimSavedTokensTotal,
          deferredTokens,
          disabledTokens,
          upstreamTokens,
          catalogTokens: estimateTokens(catalog),
          netSaving: totalTokens === 0 ? 0 : Math.max(0, 1 - residentTokens / totalTokens),
        },
        warnings: [
          ...(pp.mode === 'preset-only' && cached !== undefined && (cached.isPtc || !cached.reliable) ? ['该预设使用 PTC 根，「仅自带工具」模式无法枚举预设自带绑定，已降级为不裁剪'] : []),
          ...(presetManaged.length > 0 ? [`该预设自行改写 ${presetManaged.length} 个工具说明，治理不会对它们精简或折叠`] : []),
          ...catalogWarnings,
          ...active.flatMap(state => (state.warning ? [state.warning] : [])),
          ...active.flatMap(state => state.slimStaleWarnings ?? []),
          ...conflicts,
        ],
      });
    }

    const liveActive = [...agentStates.values()];
    const activeMainAgents = liveActive.filter(state => !isSubagent(state.agent)).length;
    const staleSlimNames = [];
    for (const [name, entry] of Object.entries(slimState.entries ?? {})) {
      const origDesc = originalDescriptionOf(name);
      if (origDesc.length > 0 && slimEntryStatus(entry, hashSourceDescription(origDesc)) === 'stale') {
        staleSlimNames.push(name);
      }
    }
    return {
      ok: true,
      generatedAt: new Date().toISOString(),
      profile: { name: profileContext?.name ?? null, dir: profileContext?.dir ?? null, policyPath: policyFile },
      config: { schemaVersion: policy.schemaVersion, updatedAt: policy.updatedAt ?? null, exists: policyState.exists, corrupt: policyState.corrupt, readable: policyState.readable !== false },
      policy,
      slim: {
        maxLength: slimState.maxLength,
        minLength: MIN_SLIM_MAX_LENGTH,
        maxAllowedLength: MAX_SLIM_MAX_LENGTH,
        recommendMinDesc: SLIM_RECOMMEND_MIN_DESC,
        readable: slimState.readable,
        corrupt: slimState.corrupt,
        entries: slimState.entries,
        staleNames: staleSlimNames.sort(),
        warnings: slimState.warnings,
      },
      summaries: {
        entries: summaryState.entries,
      },
      stalePresets,
      activeAgents: liveActive.length,
      activeMainAgents,
      activeSubagents: liveActive.length - activeMainAgents,
      presets: entries,
      scan: {
        scanned: true,
        at: scan.at,
        available: scan.history?.available ?? false,
        sessions: scan.history?.sessions ?? 0,
        files: scan.history?.files ?? 0,
        failures: scan.history?.failures ?? 0,
        toolCount: scan.tools.length,
        totalChars: scan.tools.reduce((sum, row) => sum + row.chars, 0),
        totalTokens: scan.tools.reduce((sum, row) => sum + (typeof row.tokens === 'number' ? row.tokens : estimateTokens(row.chars)), 0),
      },
      warnings: [...degraded, ...policyState.warnings, ...(policyState.corrupt && policyState.readable !== false ? ['配置文件损坏或版本不兼容，当前为零干预'] : [])],
      capabilities: {
        scan: canScan,
        restrict: canRestrict,
        register: canRegister,
        presets: canPresets,
        agents: canAgents,
        prompt: promptService !== undefined,
        web: service(ctx, 'webServer') !== undefined,
      },
    };
  }

  /**
   * Tool names actually visible to one preset (excluding tools withheld by
   * preset/upstream gates and stale configured entries), for conflict checks.
   */
  function visibleToolsForConflicts(cached, liveGlobal, activeVisible, upstream) {
    const visible = cached?.reliable === true && cached?.scopeComplete === true && cached.scopeNames !== undefined
      ? new Set([...cached.scopeNames, ...(cached.own ?? [])])
      : new Set([...liveGlobal, ...(cached?.presetNames ?? [])]);
    for (const name of upstream) visible.delete(name);
    for (const name of activeVisible) visible.add(name);
    return visible;
  }

  /** Old/parallel loader plugins visible to a preset, per §2.9. */
  function conflictsOf(visible) {
    const found = [];
    for (const legacy of CONFLICT_LOADERS) {
      if (visible.has(legacy)) found.push(`检测到同类加载器 ${legacy}，建议该预设保持直通以免双重披露互相覆盖`);
    }
    return found;
  }

  /** An error carrying the HTTP status the route should report. */
  function httpError(status, message) {
    const error = new Error(message);
    error.httpStatus = status;
    return error;
  }

  /**
   * Enforce text-before-enable gate for `slim` in `governance` mode across
   * both `PUT /presets/:id` and `POST /initialize`.
   */
  async function validatePresetSlimGate(presetId, nextPreset) {
    if (nextPreset?.mode !== 'governance') return;
    const slimToolEntries = Object.entries(nextPreset.tools ?? {}).filter(([, st]) => st === 'slim');
    if (slimToolEntries.length === 0) return;
    slimState = readSlimDescriptions(slimFile);
    if (canPresets && warm.get(presetId) === undefined) {
      await ensureWarm(presetId).catch(() => {});
    }
    const activePresetAgents = agentsOfPreset(presetId);
    const cap = capabilityForPreset(presetId, activePresetAgents[0]?.agent?.ctx);
    const exemptSet = new Set([
      ...cap.managedTools,
      ...activePresetAgents.flatMap(state => [...(state.ownLayer ?? [])]),
    ]);
    const cached = warmOf(presetId);
    const liveGlobal = globalNames() ?? new Set();
    const upstreamSet = presetUpstreamSet(cached, liveGlobal, activePresetAgents);
    const slimErrors = [];
    for (const [toolName] of slimToolEntries) {
      const liveDef = definitionOf(tools, undefined, toolName)
        ?? cached?.scopeDefs?.get(toolName)
        ?? (activePresetAgents[0] !== undefined ? definitionOf(tools, activePresetAgents[0].agent, toolName) : undefined);
      const elig = slimEligibilityOf(toolName, {
        exempt: exemptSet.has(toolName) || cap.denySlimAll === true,
        upstream: upstreamSet.has(toolName),
        conflictLoader: isConflictLoader(toolName),
        definition: liveDef,
      });
      if (!elig.eligible) {
        slimErrors.push(`tool "${toolName}" is not eligible for slim (${elig.reason})`);
        continue;
      }
      const origDesc = originalDescriptionOf(toolName, presetId, activePresetAgents[0]?.agent);
      const entry = Object.hasOwn(slimState.entries, toolName) ? slimState.entries[toolName] : undefined;
      const st = slimEntryStatus(entry, hashSourceDescription(origDesc));
      if (st !== 'ready') {
        slimErrors.push(
          st === 'stale'
            ? `tool "${toolName}" slim description is stale; re-save it before enabling slim`
            : `tool "${toolName}" requires a saved slim description before enabling slim`,
        );
      }
    }
    if (slimErrors.length > 0) throw httpError(400, slimErrors.join('; '));
  }

  /** Persist one preset policy after validation and reapply its Agents. */
  async function savePreset(presetId, body) {
    refreshPolicyIfNeeded();
    const problems = validatePresetBody(body);
    if (problems.length > 0) throw new Error(problems.join('; '));
    const normalized = normalizePolicy({ schemaVersion: 1, presets: { [presetId]: body } });
    if (normalized.corrupt) throw new Error('invalid preset policy');
    const nextPreset = normalized.policy.presets[presetId];
    await validatePresetSlimGate(presetId, nextPreset);
    const next = withPreset(policy, presetId, nextPreset);
    // An unreadable file is a conflict with the outside world, not a bad
    // request: report 409 so the client does not invite a retry of the body.
    if (policyState.exists === true && policyState.readable === false) {
      throw httpError(409, 'policy file exists but is not readable; refusing to overwrite');
    }
    // A save may overwrite a damaged or higher-schema document the plugin
    // refused to interpret; keep the previous bytes recoverable.
    const backup = backupPolicyFile();
    if (backup !== true && policyFileExists()) {
      throw httpError(500, 'policy file exists but cannot be backed up; refusing to overwrite');
    }
    try {
      policy = writePolicy(policyFile, next);
    } catch (error) {
      throw httpError(500, `policy write failed: ${error?.message ?? error}`);
    }
    policyStamp = policyFileStamp();
    policyState = { policy, warnings: normalized.warnings, corrupt: false, exists: true, readable: true };
    if (!pluginDisposed) {
      for (const state of agentStates.values()) syncAgentLoader(state);
      // A save only rebuilds `restrict()` when the resulting deny set differs:
      // re-creating an identical mask would churn the prompt prefix mid-session.
      for (const state of agentsOfPreset(presetId)) applyAgent(state);
    }
    return { preset: presetPolicy(policy, presetId), backup };
  }

  /** Remove codes that no longer exist, and the entry of a deleted preset. */
  async function cleanStale(presetId, known) {
    refreshPolicyIfNeeded();
    if (!known) {
      const presets = { ...(policy.presets ?? {}) };
      delete presets[presetId];
      const next = { ...policy, presets };
      const backup = backupPolicyFile();
      if (backup !== true && policyFileExists()) {
        throw httpError(500, 'policy file exists but cannot be backed up; refusing to overwrite');
      }
      try {
        policy = writePolicy(policyFile, next);
      } catch (error) {
        throw httpError(500, `policy write failed: ${error?.message ?? error}`);
      }
      policyStamp = policyFileStamp();
      policyState = { policy, warnings: [], corrupt: false, exists: true, readable: true };
      if (!pluginDisposed) {
        for (const state of agentStates.values()) syncAgentLoader(state);
        for (const state of agentsOfPreset(presetId)) applyAgent(state, true);
      }
      return { removed: 1, backup };
    }
    // Existence must be answered from the preset-scope cache: a deferred tool
    // is invisible in a restricted Agent view, and an idle preset has no Agent
    // at all. Refuse to delete when no authoritative view is available.
    if (canPresets) await ensureWarm(presetId).catch(() => {});
    const knownNames = knownNamesFor(presetId);
    const cached = warm.get(presetId);
    const authoritative = cached === undefined ? (globalNames()?.size ?? 0) > 0 && !canPresets : cached.scopeComplete === true;
    if (!authoritative) return { removed: 0, skipped: 'no-authoritative-view' };
    const pp = presetPolicy(policy, presetId);
    const toolsNext = {};
    for (const [toolName, value] of Object.entries(pp.tools)) {
      if (knownNames.has(toolName)) setOwn(toolsNext, toolName, value);
    }
    const removed = Object.keys(pp.tools).length - Object.keys(toolsNext).length;
    if (removed === 0) return { removed: 0, backup: false };
    const next = withPreset(policy, presetId, { ...pp, tools: toolsNext });
    const backup = backupPolicyFile();
    if (backup !== true && policyFileExists()) {
      throw httpError(500, 'policy file exists but cannot be backed up; refusing to overwrite');
    }
    try {
      policy = writePolicy(policyFile, next);
    } catch (error) {
      throw httpError(500, `policy write failed: ${error?.message ?? error}`);
    }
    policyStamp = policyFileStamp();
    policyState = { policy, warnings: [], corrupt: false, exists: true, readable: true };
    if (!pluginDisposed) {
      for (const state of agentStates.values()) syncAgentLoader(state);
      for (const state of agentsOfPreset(presetId)) applyAgent(state);
    }
    return { removed, backup };
  }

  // ── HTTP surface ───────────────────────────────────────────────────────────
  const handleRequest = async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const tail = url.pathname.slice(ROUTE_PATH.length) || '/';
      if (tail === '/state' && req.method === 'GET') {
        return sendJson(res, 200, await snapshot());
      }
      if (tail === '/summaries' && req.method === 'GET') {
        return sendJson(res, 200, {
          file: summariesFile,
          entries: summaryState.entries,
          clusters: summaryState.clusters,
          warnings: summaryState.warnings,
          corrupt: summaryState.corrupt,
          exists: summaryState.exists === true,
          draft: { ...(await draftPlan()), options: await draftCatalog() },
        });
      }
      if (tail === '/summaries' && req.method === 'PUT') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, 400, `invalid body: ${error?.message ?? error}`);
        }
        const submitted = body?.entries;
        const remove = body?.remove;
        const submittedClusters = body?.clusters;
        const removeClusters = body?.removeClusters;
        if (submitted === undefined && remove === undefined && submittedClusters === undefined && removeClusters === undefined) {
          return sendError(res, 400, 'body must provide entries, remove, clusters, or removeClusters');
        }
        if (submitted !== undefined && (submitted === null || typeof submitted !== 'object' || Array.isArray(submitted))) {
          return sendError(res, 400, 'entries must be an object map');
        }
        if (remove !== undefined && (!Array.isArray(remove) || remove.some(name => typeof name !== 'string'))) {
          return sendError(res, 400, 'remove must be an array of tool names');
        }
        if (submittedClusters !== undefined && (submittedClusters === null || typeof submittedClusters !== 'object' || Array.isArray(submittedClusters))) {
          return sendError(res, 400, 'clusters must be an object map');
        }
        if (removeClusters !== undefined && (!Array.isArray(removeClusters) || removeClusters.some(id => typeof id !== 'string'))) {
          return sendError(res, 400, 'removeClusters must be an array of cluster ids');
        }
        for (const [name, value] of Object.entries(submitted ?? {})) {
          if (!isValidToolName(name)) return sendError(res, 400, `invalid tool name ${name}`);
          if (typeof value !== 'string') return sendError(res, 400, `summary for ${name} must be a string`);
          if (codePointLength(value) > SUMMARY_MAX_LENGTH) return sendError(res, 400, `summary for ${name} exceeds ${SUMMARY_MAX_LENGTH} characters`);
        }
        for (const [clusterId, value] of Object.entries(submittedClusters ?? {})) {
          if (!isValidClusterId(clusterId)) return sendError(res, 400, `invalid cluster id ${clusterId}`);
          if (typeof value !== 'string') return sendError(res, 400, `cluster hint for ${clusterId} must be a string`);
          if (codePointLength(value) > CLUSTER_HINT_MAX_LENGTH) return sendError(res, 400, `cluster hint for ${clusterId} exceeds ${CLUSTER_HINT_MAX_LENGTH} characters`);
        }
        // Partial update: entries and clusters merge into the stored table
        // (an empty string deletes one key); remove / removeClusters delete explicit keys.
        const nextEntries = { ...summaryState.entries };
        for (const [name, value] of Object.entries(submitted ?? {})) {
          const text = value.trim();
          if (text.length === 0) delete nextEntries[name];
          else setOwn(nextEntries, name, value);
        }
        for (const name of remove ?? []) delete nextEntries[name];
        const nextClusters = { ...summaryState.clusters };
        for (const [clusterId, value] of Object.entries(submittedClusters ?? {})) {
          const text = value.trim();
          if (text.length === 0) delete nextClusters[clusterId];
          else setOwn(nextClusters, clusterId, value);
        }
        for (const clusterId of removeClusters ?? []) delete nextClusters[clusterId];
        const backup = backupSummariesFile();
        // `force`-style skip is wrong here: an existing file that could not be
        // copied must block the overwrite, otherwise the old bytes are gone.
        if (backup !== true && fileExists(summariesFile)) {
          return sendError(res, 500, 'summaries file exists but cannot be backed up; refusing to overwrite');
        }
        const result = writeSummaries(summariesFile, nextEntries, nextClusters);
        summaryState = readSummaries(summariesFile);
        // Deliberately do not touch live Agents. Their catalog text is frozen
        // at attach time, so this save applies to sessions started later.
        // Recomputing a committed section here would invalidate the prompt
        // cache prefix and surface as a misleading "system prompt update".
        return sendJson(res, 200, {
          ok: true,
          backup,
          count: result.count,
          clusterCount: result.clusterCount,
          entries: summaryState.entries,
          clusters: summaryState.clusters,
          warnings: summaryState.warnings,
        });
      }
      if (tail === '/draft-tier' && req.method === 'PUT') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, 400, `invalid body: ${error?.message ?? error}`);
        }
        const tier = body?.lengthTier;
        if (!isLengthTier(tier)) {
          return sendError(res, 400, `lengthTier must be one of ${lengthTierList().map(spec => spec.id).join(', ')}`);
        }
        const backup = backupDraftFile();
        if (backup !== true && fileExists(draftFile)) {
          return sendError(res, 500, 'draft route file exists but cannot be backed up; refusing to overwrite');
        }
        // Writing keeps the saved route: the tier is an addition to the same
        // file, not a replacement for the model choice.
        writeDraftRoute(draftFile, draftState.route, tier, draftState.language);
        draftState = readDraftRoute(draftFile);
        const spec = LENGTH_TIERS[tier];
        return sendJson(res, 200, {
          ok: true,
          lengthTier: tier,
          spec: { id: spec.id, label: spec.label, max: spec.max, batch: spec.batch, maxTokens: spec.maxTokens, descriptionChars: spec.descriptionChars },
          backup,
          draft: await draftPlan(),
        });
      }
      if (tail === '/draft-language' && req.method === 'PUT') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, 400, `invalid body: ${error?.message ?? error}`);
        }
        const language = body?.language;
        if (!isDraftLanguage(language)) {
          return sendError(res, 400, `language must be one of ${draftLanguageList().map(item => item.id).join(', ')}`);
        }
        const backup = backupDraftFile();
        if (backup !== true && fileExists(draftFile)) {
          return sendError(res, 500, 'draft route file exists but cannot be backed up; refusing to overwrite');
        }
        writeDraftRoute(draftFile, draftState.route, draftState.lengthTier, language);
        draftState = readDraftRoute(draftFile);
        return sendJson(res, 200, {
          ok: true,
          language,
          backup,
          draft: await draftPlan(),
        });
      }
      if (tail === '/draft-route' && req.method === 'PUT') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, 400, `invalid body: ${error?.message ?? error}`);
        }
        if (body?.reset === true) {
          const backup = backupDraftFile();
          if (backup !== true && fileExists(draftFile)) {
            return sendError(res, 500, 'draft route file exists but cannot be backed up; refusing to overwrite');
          }
          // Resetting the model keeps the saved tier and language: the preferences
          // are independent even though they share a file.
          writeDraftRoute(draftFile, null, draftState.lengthTier, draftState.language);
          draftState = readDraftRoute(draftFile);
          return sendJson(res, 200, { ok: true, reset: true, backup, draft: await draftPlan() });
        }
        const route = normalizeRoute(body);
        if (route === undefined) return sendError(res, 400, 'body must provide non-empty provider and model strings');
        const llm = service(ctx, 'llm');
        // Accept only a route this profile currently advertises. A catalog
        // failure is reported rather than silently saving a dead route.
        if (llm !== undefined && typeof llm.isModelInCatalog === 'function') {
          try {
            const available = await llm.isModelInCatalog(route.provider, route.model);
            if (available !== true) {
              return sendError(res, 400, `model ${route.provider}/${route.model} is not available in this profile`);
            }
          } catch (error) {
            return sendError(res, 400, `cannot verify model ${route.provider}/${route.model}: ${error?.message ?? error}`);
          }
        } else {
          const catalog = await draftCatalog();
          const listed = catalog.groups.some(group =>
            group.id === route.provider && group.models.some(model => model.id === route.model));
          // An empty catalog is a failed lookup, not permission to write.
          if (!listed) {
            return sendError(res, 400, `model ${route.provider}/${route.model} is not advertised by any provider`);
          }
        }
        const backup = backupDraftFile();
        if (backup !== true && fileExists(draftFile)) {
          return sendError(res, 500, 'draft route file exists but cannot be backed up; refusing to overwrite');
        }
        writeDraftRoute(draftFile, route, draftState.lengthTier, draftState.language);
        draftState = readDraftRoute(draftFile);
        return sendJson(res, 200, { ok: true, route, backup, draft: await draftPlan() });
      }
      if (tail === '/slim-descriptions' && req.method === 'GET') {
        slimState = readSlimDescriptions(slimFile);
        return sendJson(res, 200, {
          ok: true,
          maxLength: slimState.maxLength,
          minLength: MIN_SLIM_MAX_LENGTH,
          maxAllowedLength: MAX_SLIM_MAX_LENGTH,
          entries: slimState.entries,
          warnings: slimState.warnings,
          readable: slimState.readable,
          corrupt: slimState.corrupt,
        });
      }
      if (tail === '/slim-descriptions' && req.method === 'PUT') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, 400, `invalid body: ${error?.message ?? error}`);
        }
        if (body === null || typeof body !== 'object' || Array.isArray(body)) {
          return sendError(res, 400, 'body must be an object');
        }
        slimState = readSlimDescriptions(slimFile);
        if (slimState.exists === true && (slimState.readable === false || slimState.corrupt === true)) {
          return sendError(res, 409, 'slim descriptions file exists but is unreadable, corrupt, or newer than supported; refusing to overwrite');
        }
        let nextMaxLength = slimState.maxLength;
        if (body.maxLength !== undefined) {
          const cap = resolveSlimMaxLength(body.maxLength);
          if (!cap.valid) {
            return sendError(res, 400, `maxLength must be an integer between ${MIN_SLIM_MAX_LENGTH} and ${MAX_SLIM_MAX_LENGTH}`);
          }
          nextMaxLength = cap.maxLength;
        }
        const nextEntries = { ...slimState.entries };
        if (body.entries !== undefined) {
          if (body.entries === null || typeof body.entries !== 'object' || Array.isArray(body.entries)) {
            return sendError(res, 400, 'entries must be an object');
          }
          const presetId = typeof body.preset === 'string' && body.preset.length > 0 ? body.preset : undefined;
          if (presetId !== undefined && canPresets) await ensureWarm(presetId).catch(() => {});
          if (scanCache === undefined && canScan) await ensureScan().catch(() => {});
          const presetAgent = presetId !== undefined ? agentsOfPreset(presetId)[0]?.agent : undefined;
          for (const [toolName, value] of Object.entries(body.entries)) {
            if (!isValidToolName(toolName)) return sendError(res, 400, `invalid tool name ${JSON.stringify(toolName)}`);
            if (value === null || value === '') {
              delete nextEntries[toolName];
              continue;
            }
            if (typeof value !== 'string') return sendError(res, 400, `slim description for "${toolName}" must be a string`);
            const cleaned = normalizeDescription(value);
            if (cleaned.length === 0) {
              delete nextEntries[toolName];
              continue;
            }
            const liveDef = definitionOf(tools, undefined, toolName)
              ?? (presetAgent !== undefined ? definitionOf(tools, presetAgent, toolName) : undefined);
            if (liveDef !== undefined && hasDynamicDescription(liveDef)) {
              return sendError(res, 400, `tool "${toolName}" has a dynamic description getter and cannot be slimmed`);
            }
            const problem = validateSlimDescription(cleaned, nextMaxLength);
            if (problem !== null) return sendError(res, 400, `${toolName}: ${problem}`);
            const origDesc = originalDescriptionOf(toolName, presetId, presetAgent);
            if (origDesc.length === 0) {
              return sendError(res, 400, `no original description is available for tool "${toolName}"`);
            }
            setOwn(nextEntries, toolName, {
              description: cleaned,
              sourceHash: hashSourceDescription(origDesc),
            });
          }
        }
        const backup = backupSlimFile();
        if (backup !== true && fileExists(slimFile)) {
          return sendError(res, 500, 'slim descriptions file exists but cannot be backed up; refusing to overwrite');
        }
        writeSlimDescriptions(slimFile, { maxLength: nextMaxLength, entries: nextEntries });
        slimState = readSlimDescriptions(slimFile);
        return sendJson(res, 200, {
          ok: true,
          backup,
          maxLength: slimState.maxLength,
          entries: slimState.entries,
          warnings: slimState.warnings,
        });
      }
      if (tail === '/slim-descriptions/draft' && req.method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, 400, `invalid body: ${error?.message ?? error}`);
        }
        const requested = Array.isArray(body?.names)
          ? [...new Set(body.names.filter(name => typeof name === 'string' && name.length > 0))]
          : [];
        if (requested.length === 0) return sendError(res, 400, 'names must be a non-empty array of tool names');
        if (requested.length > SLIM_DRAFT_BATCH) {
          return sendError(res, 400, `at most ${SLIM_DRAFT_BATCH} tools can be drafted per slim request`);
        }
        const presetId = typeof body?.preset === 'string' && body.preset.length > 0 ? body.preset : undefined;
        if (presetId !== undefined && canPresets) {
          const registry = await presetList();
          if (!registry.some(preset => preset.id === presetId)) {
            return sendError(res, 400, `unknown preset ${presetId}`);
          }
        }
        const plan = await draftPlan();
        if (plan.enabled !== true) return sendJson(res, 501, { ok: false, reason: plan.reason, draft: plan });
        const draftLanguage = body?.language !== undefined ? body.language : plan.language;
        if (!isDraftLanguage(draftLanguage)) {
          return sendError(res, 400, `language must be one of ${draftLanguageList().map(item => item.id).join(', ')}`);
        }
        const capRes = body?.maxLength !== undefined ? resolveSlimMaxLength(body.maxLength) : { maxLength: slimState.maxLength, valid: true };
        if (!capRes.valid) {
          return sendError(res, 400, `maxLength must be an integer between ${MIN_SLIM_MAX_LENGTH} and ${MAX_SLIM_MAX_LENGTH}`);
        }
        if (presetId !== undefined && canPresets) await ensureWarm(presetId).catch(() => {});
        if (scanCache === undefined && canScan) await ensureScan().catch(() => {});
        const items = [];
        for (const toolName of requested) {
          const liveDef = definitionOf(tools, undefined, toolName);
          if (liveDef !== undefined && hasDynamicDescription(liveDef)) continue;
          const description = originalDescriptionOf(toolName, presetId);
          if (description.length > 0) items.push({ name: toolName, description });
        }
        if (items.length === 0) return sendError(res, 400, 'no static description is available for the requested tools');
        try {
          const drafts = await draftSlimDescriptions(
            draftSelection(plan),
            items,
            capRes.maxLength,
            draftLanguage,
          );
          const overLimit = Object.keys(drafts).filter(toolName => codePointLength(drafts[toolName]) > capRes.maxLength);
          return sendJson(res, 200, {
            ok: true,
            drafts,
            ...(overLimit.length > 0 ? { overLimit } : {}),
            maxLength: capRes.maxLength,
            language: draftLanguage,
            model: { provider: plan.provider, model: plan.model },
          });
        } catch (error) {
          return sendError(res, 502, `slim drafting failed: ${error?.message ?? error}`);
        }
      }
      if (tail === '/summaries/draft' && req.method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, 400, `invalid body: ${error?.message ?? error}`);
        }
        const requested = Array.isArray(body?.names)
          ? [...new Set(body.names.filter(name => typeof name === 'string' && name.length > 0))]
          : [];
        if (requested.length === 0) return sendError(res, 400, 'names must be a non-empty array of tool names');
        const presetId = typeof body?.preset === 'string' && body.preset.length > 0 ? body.preset : undefined;
        // Without a declarative preset registry the panel still drafts against
        // the synthetic `standard` view; only validate when the registry exists.
        if (presetId !== undefined && canPresets) {
          const registry = await presetList();
          if (!registry.some(preset => preset.id === presetId)) {
            return sendError(res, 400, `unknown preset ${presetId}`);
          }
        }
        const plan = await draftPlan();
        // The per-request cap moves with the tier: a detailed draft is about
        // five times longer, so the compact batching shape would truncate the
        // JSON reply into something unparseable.
        const spec = LENGTH_TIERS[plan.lengthTier] ?? LENGTH_TIERS[DEFAULT_LENGTH_TIER];
        if (requested.length > spec.batch) {
          return sendError(res, 400, `at most ${spec.batch} tools can be drafted per request in the ${spec.id} tier`);
        }
        if (plan.enabled !== true) return sendJson(res, 501, { ok: false, reason: plan.reason, draft: plan });
        const draftLanguage = body?.language !== undefined ? body.language : plan.language;
        if (!isDraftLanguage(draftLanguage)) {
          return sendError(res, 400, `language must be one of ${draftLanguageList().map(item => item.id).join(', ')}`);
        }
        // Cold start: `/state` has not populated the preset cache or the scan
        // snapshot yet, so every requested tool would look description-less.
        // Warm them here instead of returning "no description" for valid tools.
        if (presetId !== undefined && canPresets) await ensureWarm(presetId).catch(() => {});
        if (scanCache === undefined && canScan) await ensureScan().catch(() => {});
        const items = [];
        for (const name of requested) {
          const cached = presetId === undefined || !canPresets ? undefined : warmOf(presetId)?.toolMap?.get(name)?.description;
          const scanned = scanCache?.descriptions !== undefined && Object.hasOwn(scanCache.descriptions, name) ? scanCache.descriptions[name] : undefined;
          const description = cached ?? scanned ?? '';
          if (typeof description === 'string' && description.length > 0) items.push({ name, description });
        }
        if (items.length === 0) return sendError(res, 400, 'no description is available for the requested tools');
        const includeClusterHints = body?.includeClusterHints === true;
        if (body?.clusterHints !== undefined && (body.clusterHints === null || typeof body.clusterHints !== 'object' || Array.isArray(body.clusterHints))) {
          return sendError(res, 400, 'clusterHints must be an object map');
        }
        if (body?.siblingTools !== undefined && !Array.isArray(body.siblingTools)) {
          return sendError(res, 400, 'siblingTools must be an array');
        }
        if (body?.clusterToolCounts !== undefined && (body.clusterToolCounts === null || typeof body.clusterToolCounts !== 'object' || Array.isArray(body.clusterToolCounts))) {
          return sendError(res, 400, 'clusterToolCounts must be an object map');
        }
        const effectiveClusterHints = { ...summaryState.clusters };
        for (const [clusterId, value] of Object.entries(body?.clusterHints ?? {})) {
          if (!isValidClusterId(clusterId) || typeof value !== 'string') continue;
          const trimmed = truncateCodePoints(normalizeSummary(value), CLUSTER_HINT_MAX_LENGTH);
          if (trimmed.length === 0) delete effectiveClusterHints[clusterId];
          else setOwn(effectiveClusterHints, clusterId, trimmed);
        }
        const siblingTools = [];
        for (const entry of Array.isArray(body?.siblingTools) ? body.siblingTools.slice(0, 24) : []) {
          if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string' || !isValidToolName(entry.name)) continue;
          const summary = typeof entry.summary === 'string'
            ? truncateCodePoints(normalizeSummary(entry.summary), SUMMARY_MAX_LENGTH)
            : '';
          siblingTools.push({ name: entry.name, ...(summary.length > 0 ? { summary } : {}) });
        }
        const clusterToolCounts = {};
        for (const [clusterId, value] of Object.entries(body?.clusterToolCounts ?? {})) {
          if (!isValidClusterId(clusterId) || typeof value !== 'number' || !Number.isInteger(value) || value < 0) continue;
          setOwn(clusterToolCounts, clusterId, value);
        }
        try {
          const { drafts, clusterHints } = await draftSummaries(
            draftSelection(plan),
            items,
            plan.lengthTier,
            {
              includeClusterHints,
              clusterHints: effectiveClusterHints,
              language: draftLanguage,
              siblingTools,
              ...(Object.keys(clusterToolCounts).length > 0 ? { clusterToolCounts } : {}),
            },
          );
          return sendJson(res, 200, {
            ok: true,
            drafts,
            ...(includeClusterHints ? { clusterHints } : {}),
            lengthTier: plan.lengthTier,
            language: draftLanguage,
            model: { provider: plan.provider, model: plan.model },
          });
        } catch (error) {
          return sendError(res, 502, `drafting failed: ${error?.message ?? error}`);
        }
      }
      if (tail === '/initialize' && req.method === 'POST') {
        refreshPolicyIfNeeded();
        if (policyState.exists === true && policyState.readable === false) {
          return sendError(res, 409, 'policy file exists but is not readable; refusing to overwrite');
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, 400, `invalid body: ${error?.message ?? error}`);
        }
        const submitted = body?.presets;
        // An empty object is a deliberate "all presets stay passthrough"
        // decision and must still create the file, which is what marks the
        // profile as initialized.
        if (submitted === null || typeof submitted !== 'object' || Array.isArray(submitted)) {
          return sendError(res, 400, 'body must provide a presets object');
        }
        const registry = (await presetList()).filter(preset => !preset.broken);
        const knownIds = new Set(registry.map(preset => preset.id));
        if (!canPresets && !knownIds.has('standard')) knownIds.add('standard');
        const presets = {};
        for (const [presetId, entry] of Object.entries(submitted)) {
          if (!knownIds.has(presetId)) return sendError(res, 400, `unknown preset ${presetId}`);
          const problems = validatePresetBody(entry);
          if (problems.length > 0) return sendError(res, 400, `${presetId}: ${problems.join('; ')}`);
          presets[presetId] = entry;
        }
        // The client filters stale/broken presets out of the wizard payload.
        // Keep their configured entries instead of deleting them silently; a
        // preset that is temporarily unavailable must survive a re-run.
        const preserved = {};
        for (const [presetId, entry] of Object.entries(policy.presets ?? {})) {
          if (!knownIds.has(presetId) && submitted[presetId] === undefined) preserved[presetId] = entry;
        }
        // Validate the whole document before touching the disk: a wizard run
        // must be all-or-nothing, never half a policy.
        const normalized = normalizePolicy({ schemaVersion: 1, presets: { ...preserved, ...presets } });
        if (normalized.corrupt) return sendError(res, 400, normalized.warnings.join('; ') || 'invalid preset policies');
        for (const [presetId, nextPreset] of Object.entries(normalized.policy.presets ?? {})) {
          try {
            await validatePresetSlimGate(presetId, nextPreset);
          } catch (error) {
            return sendError(res, error?.httpStatus ?? 400, `${presetId}: ${error?.message ?? error}`);
          }
        }
        const backup = backupPolicyFile();
        if (backup !== true && policyFileExists()) {
          return sendError(res, 500, 'policy file exists but cannot be backed up; refusing to overwrite');
        }
        const next = writePolicy(policyFile, { schemaVersion: 1, presets: normalized.policy.presets });
        policy = next;
        policyStamp = policyFileStamp();
        policyState = { policy, warnings: normalized.warnings, corrupt: false, exists: true, readable: true };
        if (!pluginDisposed) {
          for (const state of agentStates.values()) syncAgentLoader(state);
          // Warm the preset scopes first: applying before the scope cache exists
          // leaves the previous mask in place while the response already claims
          // the new policy is live.
          await refreshAllWarm();
          if (!pluginDisposed) {
            for (const state of agentStates.values()) applyAgent(state);
          }
        }
        return sendJson(res, 200, {
          ok: true,
          initialized: true,
          backup,
          presets: Object.keys(policy.presets ?? {}),
          preserved: Object.keys(preserved),
          policy,
        });
      }
      if (tail === '/rescan' && req.method === 'POST') {
        // Never clear the cache before the new scan is stored: a concurrent
        // GET /state or a second click would dereference `undefined`.
        const scan = await ensureScan(true);
        return sendJson(res, 200, { ok: true, scan: { at: scan.at, available: scan.history?.available ?? false, sessions: scan.history?.sessions ?? 0 } });
      }
      const match = /^\/presets\/([^/]+)(?:\/(clean-stale))?$/.exec(tail);
      if (match !== null) {
        let presetId;
        try {
          presetId = decodeURIComponent(match[1]);
        } catch {
          return sendError(res, 400, 'invalid preset id encoding');
        }
        refreshPolicyIfNeeded();
        const presets = await presetList();
        const known = presets.some(preset => preset.id === presetId) || (!canPresets && presetId === 'standard');
        const configured = Object.hasOwn(policy.presets ?? {}, presetId);
        if (!known && !(match[2] === 'clean-stale' && configured)) return sendError(res, 404, `unknown preset ${presetId}`);
        if (match[2] === 'clean-stale' && req.method === 'POST') {
          return sendJson(res, 200, { ok: true, ...(await cleanStale(presetId, known)) });
        }
        if (match[2] === undefined && req.method === 'PUT') {
          let body;
          try {
            body = await readJsonBody(req);
          } catch (error) {
            return sendError(res, 400, `invalid body: ${error?.message ?? error}`);
          }
          if (body === undefined || body === null || typeof body !== 'object') {
            return sendError(res, 400, 'body must be a preset policy object');
          }
          try {
            return sendJson(res, 200, { ok: true, ...(await savePreset(presetId, body)) });
          } catch (error) {
            return sendError(res, error?.httpStatus ?? 400, error?.message ?? String(error));
          }
        }
        return sendError(res, 405, 'method not allowed');
      }
      return sendError(res, 404, 'not found');
    } catch (error) {
      return sendError(res, 500, redactError(error));
    }
  };

  try {
    ctx.inject(['webServer'], webCtx => {
      const webServer = service(webCtx, 'webServer');
      if (webServer === undefined || typeof webServer.register !== 'function') return;
      webCtx.effect(() =>
        webServer.register({
          kind: 'prefix',
          path: ROUTE_PATH,
          auth: 'required',
          handler: handleRequest,
        }),
      );
    });
  } catch (error) {
    degraded.push(`web route registration failed: ${error?.message ?? error}`);
  }

  // ── lifecycle wiring ───────────────────────────────────────────────────────
  // Register Agent teardown BEFORE listeners so Cordis LIFO disposal
  // unsubscribes every event listener before Agent masks/loaders are torn down,
  // and register the `pluginDisposed` flip LAST so it runs FIRST before any
  // disposer can emit `tools/change` or resume an in-flight attach.
  ctx.effect(() => () => {
    pluginDisposed = true;
    while (agentStates.size > 0) {
      for (const [id, state] of [...agentStates.entries()]) {
        detachAgent({ agent: state.agent });
        agentStates.delete(id);
      }
    }
    attachingAgents.clear();
  });
  ctx.effect(() => ctx.on('agent/created', created => {
    if (pluginDisposed) return;
    attachAgent(created).catch(error => {
      logger(`agent attach failed: ${error?.message ?? error}`);
    });
  }));
  ctx.effect(() => ctx.on('agent/disposed', disposed => {
    try {
      detachAgent(disposed);
    } catch (error) {
      logger(`agent detach failed: ${error?.message ?? error}`);
    }
  }));
  ctx.effect(() => ctx.on('agent-preset/selected', (sessionId, presetId) => {
    if (pluginDisposed) return;
    onPresetSelected(sessionId, presetId);
  }));
  ctx.effect(() => ctx.on('tools/change', onToolsChange));
  ctx.effect(() => () => {
    pluginDisposed = true;
  });

  // Adopt Agents that already exist when the plugin loads late.
  try {
    for (const agent of agents?.list?.() ?? []) attachAgent({ agent }).catch(error => logger(`agent adoption failed: ${error?.message ?? error}`));
  } catch (error) {
    logger(`initial agent adoption failed: ${error?.message ?? error}`);
  }

  // A profile with no policy file is uninitialized: skip the startup scan and
  // preset warm-up so an untouched install costs nothing until the wizard or
  // the first session actually needs them (§2.7.1 item 10).
  if (policyState.exists === true) {
    void refreshAllWarm();
    void ensureScan().catch(error => logger(`initial scan failed: ${error?.message ?? error}`));
  }
}

export { MODES };
