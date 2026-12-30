/**
 * dsh-tool-governance: per-preset tool governance for DeepSeek Harness.
 *
 * Modes: `passthrough` (zero intervention), `governance` (resident / slim /
 * deferred / disabled with a static catalog plus `tg_load_tools`), and
 * `preset-only` (keep only the preset's own tools and an explicit allow-list).
 * @module tool-governance
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createDraftAuxRoute } from './core/aux-model.js';
import { MODES, emptyPolicy, policyPath, readPolicy } from './core/config.js';
import { draftPath, readDraftRoute } from './core/draft.js';
import { loadPresetCapabilities } from './core/preset-capabilities.js';
import { LOADED_STATE_DEFINITION } from './core/sessions.js';
import { readSlimDescriptions, slimPath } from './core/slim.js';
import { readSummaries, summariesPath } from './core/summaries.js';
import { createAgentGovernor } from './runtime/agent-governor.js';
import { createDraftingService } from './runtime/drafting.js';
import { createFileTx, fileReadable, fileStamp } from './runtime/file-tx.js';
import { loadCatalogSummaries, service } from './runtime/host-tools.js';
import { createHttpHandler } from './runtime/http-api.js';
import { createSnapshotService } from './runtime/snapshot.js';

/** Cordis plugin name. */
export const name = 'tool-governance';

/** Required services; every use below is still capability-probed. */
export const inject = ['tools', 'agentPresets', 'agents'];

const ROUTE_PATH = '/api/plugins/tool-governance';
/** Cap on the persisted loaded-set fallback, one entry per main Session. */
const MAX_STATE_SESSIONS = 200;
/** Upper bound on retained unique capability-degradation diagnostics. */
const MAX_DEGRADED_ENTRIES = 64;

/** Curated summaries, resolved once per process. */
const CATALOG_SUMMARIES = loadCatalogSummaries();
/** Preset compatibility capability table, resolved once per process. */
const PRESET_CAPABILITIES = loadPresetCapabilities();

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {object} [config] - optional plugin configuration (`draftProvider`, `draftModel`, `sessionsLimit`).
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
  const stateFile = join(policyFile, '..', 'tool-governance-state.json');
  const sessionsRoot = join(home, 'sessions');

  let summaryState = readSummaries(summariesFile);
  let slimState = readSlimDescriptions(slimFile);
  let draftState = readDraftRoute(draftFile);

  const degraded = [];
  const addDegraded = (message) => {
    const text = String(message ?? '');
    if (text.length === 0 || degraded.includes(text)) return;
    if (degraded.length >= MAX_DEGRADED_ENTRIES) degraded.shift();
    degraded.push(text);
  };
  const probe = (ok, capability) => {
    if (!ok) addDegraded(`upstream capability missing: ${capability}`);
    return ok;
  };

  const capabilities = {
    canScan: probe(
      (typeof tools?.visible === 'function' || typeof tools?.getAll === 'function')
        && (typeof tools?.registered === 'function' || typeof tools?.get === 'function'),
      'tools.getAll/get',
    ),
    canRestrict: probe(typeof tools?.restrict === 'function', 'tools.restrict'),
    canRegister: probe(typeof tools?.register === 'function', 'tools.register'),
    canPresets: probe(
      typeof agentPresets?.list === 'function' && typeof agentPresets?.composedPreset === 'function',
      'agentPresets.list/composedPreset',
    ),
    canAgents: probe(typeof agents?.list === 'function', 'agents.list'),
  };

  let policyState = { policy: emptyPolicy(), warnings: [], corrupt: false, exists: false, readable: true };
  try {
    policyState = readPolicy(policyFile);
  } catch (error) {
    addDegraded(`policy read failed: ${error?.message ?? error}`);
  }
  let policy = policyState.policy;
  /** True once any readable, non-corrupt policy document has been adopted (from disk or write). */
  let policyWasAdopted = policyState.exists === true && policyState.readable === true && policyState.corrupt !== true;
  let policyStamp = fileStamp(policyFile);
  let pluginDisposed = false;
  const pluginAbort = new AbortController();

  const logger = (message) => {
    try {
      ctx.logger?.('tool-governance')?.warn?.(message);
    } catch {
      // Logging must never break a tool pipeline.
    }
  };

  const fileTx = createFileTx({ logger });
  const loadedStore = fileTx.createLoadedStore(stateFile, MAX_STATE_SESSIONS);

  // DSH 0.4 auxiliary-model slot for drafting routes (optional; degrades safely).
  const draftAux = createDraftAuxRoute({
    ctx,
    getService: () => service(ctx, 'auxiliaryModel'),
    logger,
  });
  ctx.effect(() => () => draftAux.dispose());

  // DSH 0.4 `sessionData` registration with safe sync & async disposer cleanup.
  try {
    const sessionData = service(ctx, 'sessionData');
    if (typeof sessionData?.register === 'function') {
      const releaseOf = (handle) => (
        typeof handle === 'function'
          ? handle
          : (typeof handle?.dispose === 'function' ? () => handle.dispose() : undefined)
      );
      const registered = sessionData.register(LOADED_STATE_DEFINITION);
      const syncRelease = releaseOf(registered);
      if (syncRelease !== undefined) {
        ctx.effect(() => () => {
          try { syncRelease(); } catch {}
        });
      } else if (registered !== null && typeof registered === 'object' && typeof registered.then === 'function') {
        let asyncRelease;
        let disposedEarly = false;
        ctx.effect(() => () => {
          disposedEarly = true;
          try { asyncRelease?.(); } catch {}
          asyncRelease = undefined;
        });
        Promise.resolve(registered)
          .then(resolved => {
            const off = releaseOf(resolved);
            if (off === undefined) return;
            if (disposedEarly || pluginDisposed) {
              try { off(); } catch {}
              return;
            }
            asyncRelease = off;
          })
          .catch(() => {});
      }
    }
  } catch (error) {
    addDegraded(`sessionData register failed: ${error?.message ?? error}`);
  }

  let governor;
  let snapshots;

  function adoptPolicyFromDisk() {
    if (pluginDisposed) return;
    let next;
    try {
      next = readPolicy(policyFile);
    } catch (error) {
      next = { policy: emptyPolicy(), warnings: [`policy read failed: ${error?.message ?? error}`], corrupt: true, exists: true, readable: false };
    }
    policyState = next;
    policyStamp = fileStamp(policyFile);
    // Keep the last adopted policy and masks if the file turns unreadable or
    // corrupt while running (never fail open).
    if (next.exists === true && (next.readable === false || next.corrupt === true) && policyWasAdopted) return;
    policy = next.policy;
    if (next.exists === true && next.readable === true && next.corrupt !== true) {
      policyWasAdopted = true;
    }
    for (const state of governor.agentStates.values()) {
      governor.syncAgentLoader(state);
      governor.applyAgent(state);
    }
  }

  function refreshPolicyIfNeeded() {
    const stamp = fileStamp(policyFile);
    if (
      stamp !== policyStamp
      || policyState.readable === false
      || (policyState.exists === true && !fileReadable(policyFile))
    ) {
      adoptPolicyFromDisk();
    }
  }

  const runtime = {
    isDisposed: () => pluginDisposed,
    getPolicy: () => policy,
    getPolicyState: () => policyState,
    getSummaryState: () => summaryState,
    setSummaryState: (next) => { summaryState = next; },
    getSlimState: () => slimState,
    setSlimState: (next) => { slimState = next; },
    getDraftState: () => draftState,
    setDraftState: (next) => { draftState = next; },
    getDegraded: () => degraded,
    addDegraded,
    getScanCache: () => snapshots?.getScanCache?.(),
    refreshPolicyIfNeeded,
    adoptWrittenPolicy(written, warnings = []) {
      policy = written;
      policyStamp = fileStamp(policyFile);
      policyState = { policy: written, warnings, corrupt: false, exists: true, readable: true };
      policyWasAdopted = true;
    },
  };

  governor = createAgentGovernor({
    ctx,
    tools,
    agentPresets,
    agents,
    promptService,
    capabilities,
    logger,
    loadedStore,
    catalogSummaries: CATALOG_SUMMARIES,
    presetCapabilities: PRESET_CAPABILITIES,
    runtime,
  });

  snapshots = createSnapshotService({
    ctx,
    config,
    tools,
    agentPresets,
    promptService,
    profileContext,
    policyFile,
    sessionsRoot,
    capabilities,
    catalogSummaries: CATALOG_SUMMARIES,
    governor,
    runtime,
  });

  const drafting = createDraftingService({
    ctx,
    config,
    draftAux,
    getDraftState: () => draftState,
    logger,
    pluginSignal: pluginAbort.signal,
  });

  const handleRequest = createHttpHandler({
    ctx,
    routePath: ROUTE_PATH,
    tools,
    capabilities,
    files: { policyFile, summariesFile, slimFile, draftFile },
    fileTx,
    governor,
    snapshots,
    drafting,
    runtime,
  });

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
    addDegraded(`web route registration failed: ${error?.message ?? error}`);
  }

  // ── lifecycle wiring ───────────────────────────────────────────────────────
  // Register Agent teardown BEFORE listeners so Cordis LIFO disposal
  // unsubscribes every event listener before Agent masks/loaders are torn down,
  // and register the `pluginDisposed` flip LAST so it runs FIRST before any
  // disposer can emit `tools/change` or resume an in-flight attach.
  ctx.effect(() => () => {
    pluginDisposed = true;
    pluginAbort.abort();
    governor.disposeAllAgents();
  });
  ctx.effect(() => ctx.on('agent/created', created => {
    if (pluginDisposed) return;
    return governor.attachAgent(created).catch(error => {
      logger(`agent attach failed: ${error?.message ?? error}`);
    });
  }));
  ctx.effect(() => ctx.on('agent/disposed', disposed => {
    try {
      governor.detachAgent(disposed);
    } catch (error) {
      logger(`agent detach failed: ${error?.message ?? error}`);
    }
  }));
  ctx.effect(() => ctx.on('agent-preset/selected', (sessionId, presetId) => {
    if (pluginDisposed) return;
    governor.onPresetSelected(sessionId, presetId);
  }));
  ctx.effect(() => ctx.on('tools/change', governor.onToolsChange));
  ctx.effect(() => () => {
    pluginDisposed = true;
    pluginAbort.abort();
  });

  // Adopt Agents that already exist when the plugin loads late.
  try {
    for (const agent of agents?.list?.() ?? []) {
      governor.attachAgent({ agent }).catch(error => logger(`agent adoption failed: ${error?.message ?? error}`));
    }
  } catch (error) {
    logger(`initial agent adoption failed: ${error?.message ?? error}`);
  }

  if (policyState.exists === true) {
    void governor.refreshAllWarm().catch(error => logger(`initial warm failed: ${error?.message ?? error}`));
    void snapshots.ensureScan().catch(error => logger(`initial scan failed: ${error?.message ?? error}`));
  }
}

export { MODES };
