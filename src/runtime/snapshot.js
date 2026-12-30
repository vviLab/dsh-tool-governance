/**
 * Environment scan and `/api/plugins/tool-governance/state` snapshot builder.
 * @module tool-governance/runtime/snapshot
 */
import { LOADER_TOOL, RESERVED_TOOL, presetPolicy, setOwn } from '../core/config.js';
import { buildClusters, clusterHintOf } from '../core/clusters.js';
import { CONFLICT_LOADERS, catalogText, isConflictLoader, isSubagent, shouldGovernAgent, summaryFor } from '../core/policy.js';
import { clustersWithFrequency, describeTools, estimateTokens, sessionCount } from '../core/scan.js';
import { scanHistory } from '../core/sessions.js';
import {
  MAX_SLIM_MAX_LENGTH,
  MIN_SLIM_MAX_LENGTH,
  SLIM_RECOMMEND_MIN_DESC,
  hashSourceDescription,
  slimEntryStatus,
} from '../core/slim.js';
import { codePointLength } from '../core/summaries.js';
import { collectPluginToolMap, resolveToolSource } from '../core/tool-sources.js';
import { definitionOf, definitionsIn, namesOf, redactText, service, slimEligibilityOf } from './host-tools.js';

const DEFAULT_SESSION_LIMIT = 400;
const MAX_PLUGIN_SOURCE_CACHE_ENTRIES = 500;

/**
 * Create the environment scan & Web UI state snapshot service.
 * @param {object} deps - runtime dependencies.
 */
export function createSnapshotService({
  ctx,
  config,
  tools,
  agentPresets,
  promptService,
  profileContext,
  policyFile,
  sessionsRoot,
  capabilities,
  catalogSummaries,
  governor,
  runtime,
}) {
  const { canScan, canRestrict, canRegister, canPresets, canAgents } = capabilities;
  const pluginSourceCache = new Map();
  let scanCache;
  let scanRun;

  function trimPluginSourceCache() {
    if (pluginSourceCache.size <= MAX_PLUGIN_SOURCE_CACHE_ENTRIES) return;
    const excess = pluginSourceCache.size - MAX_PLUGIN_SOURCE_CACHE_ENTRIES;
    let removed = 0;
    for (const key of pluginSourceCache.keys()) {
      pluginSourceCache.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }

  async function runScan() {
    if (!canScan) {
      throw new Error('tool registry unavailable; environment scan impossible');
    }
    if (canPresets) await governor.refreshAllWarm();
    const definitions = definitionsIn(tools, undefined);
    const globalRows = describeTools(definitions).tools;
    const history = await scanHistory({ root: sessionsRoot, limit: config?.sessionsLimit ?? DEFAULT_SESSION_LIMIT });
    const byName = new Map();
    for (const row of globalRows) byName.set(row.name, row);
    for (const cached of governor.warm.values()) {
      for (const [name, row] of cached.toolMap ?? []) if (!byName.has(name)) byName.set(name, row);
    }
    const rows = [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
    const names = new Set(rows.map(row => row.name));
    const descriptions = {};
    for (const row of rows) setOwn(descriptions, row.name, row.description);
    const frequency = {};
    for (const [toolName, row] of Object.entries(history.tools ?? {})) setOwn(frequency, toolName, row);
    scanCache = {
      at: new Date().toISOString(),
      tools: rows,
      names,
      descriptions,
      history,
      frequency,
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

  async function presetList() {
    if (!canPresets) return [];
    try {
      const list = await agentPresets.list();
      return list.map(preset => ({
        id: preset.id,
        name: preset.name ?? preset.id,
        broken: preset.broken === true,
        order: preset.order ?? 0,
      }));
    } catch (error) {
      runtime.addDegraded(`preset list failed: ${error?.message ?? error}`);
      return [];
    }
  }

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

  function visibleToolsForConflicts(cached, liveGlobal, activeVisible, upstream) {
    const visible = cached?.reliable === true && cached?.scopeComplete === true && cached.scopeNames !== undefined
      ? new Set([...cached.scopeNames, ...(cached.own ?? [])])
      : new Set([...liveGlobal, ...(cached?.presetNames ?? [])]);
    for (const name of upstream) visible.delete(name);
    for (const name of activeVisible) visible.add(name);
    return visible;
  }

  function conflictsOf(visible) {
    const found = [];
    for (const legacy of CONFLICT_LOADERS) {
      if (visible.has(legacy)) found.push(`检测到同类加载器 ${legacy}，建议该预设保持直通以免双重披露互相覆盖`);
    }
    return found;
  }

  async function uninitializedSnapshot() {
    const presets = await presetList();
    const policy = runtime.getPolicy();
    const policyState = runtime.getPolicyState();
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
        const cap = governor.capabilityForPreset(preset.id);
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
      warnings: [...runtime.getDegraded(), ...policyState.warnings].map(redactText),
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

  async function snapshot() {
    runtime.refreshPolicyIfNeeded();
    const policy = runtime.getPolicy();
    const policyState = runtime.getPolicyState();
    const summaryState = runtime.getSummaryState();
    const slimState = runtime.getSlimState();
    if (policyState.exists !== true && scanCache === undefined) return uninitializedSnapshot();

    const presets = await presetList();
    let scan;
    try {
      scan = await ensureScan();
    } catch (error) {
      scan = {
        at: new Date().toISOString(),
        tools: [],
        names: new Set(),
        descriptions: {},
        history: { available: false, sessions: 0, files: 0, failures: 0, tools: {} },
        frequency: {},
      };
      runtime.addDegraded(`environment scan failed: ${error?.message ?? error}`);
    }
    const global = scan.names;
    const liveGlobal = governor.globalNames() ?? global;
    const configuredIds = Object.keys(policy.presets ?? {});
    const registryIds = new Set(presets.map(preset => preset.id));
    const stalePresets = configuredIds.filter(presetId => !registryIds.has(presetId));
    const presetIds = [...new Set([
      ...presets.map(preset => preset.id),
      ...configuredIds,
      ...[...governor.agentStates.values()].map(state => state.preset),
    ])];
    if (!presetIds.includes('standard')) presetIds.unshift('standard');

    const scanToolByName = new Map(scan.tools.map(item => [item.name, item]));
    const entries = [];
    const pluginMap = await collectPluginToolMap(ctx, agentPresets, pluginSourceCache);
    trimPluginSourceCache();

    for (const presetId of presetIds) {
      const known = presets.find(preset => preset.id === presetId);
      const pp = presetPolicy(policy, presetId);
      if (canPresets) await governor.ensureWarm(presetId).catch(() => {});
      const cached = governor.warm.get(presetId);
      const active = governor.agentsOfPreset(presetId);
      const mainActive = active.filter(state => !isSubagent(state.agent));
      const subActive = active.filter(state => isSubagent(state.agent));
      const scopeGoverns = active.length === 0
        || active.some(state => shouldGovernAgent(state.agent, pp.subagents));
      const cap = governor.capabilityForPreset(presetId, active[0]?.agent?.ctx);
      const exempt = new Set([
        ...cap.managedTools,
        ...active.flatMap(state => [...(state.ownLayer ?? [])]),
      ]);
      const activeVisible = new Set();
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
          // Disposed Agent contributes nothing.
        }
      }
      const knownNames = governor.knownNamesFor(presetId);
      const configured = new Set(Object.keys(pp.tools));
      const candidate = new Set([...liveGlobal, ...(cached?.presetNames ?? []), ...configured]);
      const upstream = presetUpstreamSet(cached, liveGlobal, active);
      const stale = new Set(active.flatMap(state => [...state.stale]));
      const presetOwnSet = new Set([...(cached?.scopeNames ?? cached?.own ?? [])].filter(item => !liveGlobal.has(item)));
      const rows = [];
      for (const toolName of candidate) {
        if (toolName === LOADER_TOOL) continue;
        const state = Object.hasOwn(pp.tools, toolName) ? pp.tools[toolName] : 'resident';
        const row = scanToolByName.get(toolName);
        const freq = scan.frequency !== undefined && Object.hasOwn(scan.frequency, toolName) ? scan.frequency[toolName] : undefined;
        const callSessions = freq === undefined ? null : sessionCount(freq.callSessions);
        const offeredSessions = freq === undefined ? null : Math.max(sessionCount(freq.visibleSessions), callSessions);
        const scannedDesc = scan.descriptions !== undefined && Object.hasOwn(scan.descriptions, toolName)
          ? scan.descriptions[toolName]
          : undefined;
        const description = cached?.toolMap?.get(toolName)?.description ?? scannedDesc ?? '';
        const isConflictLoaderTool = isConflictLoader(toolName);
        const deferredActive = pp.mode === 'governance'
          && state === 'deferred'
          && !upstream.has(toolName)
          && knownNames.has(toolName)
          && scopeGoverns
          && !exempt.has(toolName)
          && !isConflictLoaderTool;
        const effectiveState = (exempt.has(toolName) || isConflictLoaderTool) && state !== 'resident' ? 'resident' : state;
        const liveDef = (active[0] !== undefined ? definitionOf(tools, active[0].agent, toolName) : undefined)
          ?? definitionOf(tools, undefined, toolName);
        const elig = slimEligibilityOf(toolName, {
          exempt: exempt.has(toolName) || cap.denySlimAll === true,
          upstream: upstream.has(toolName),
          conflictLoader: isConflictLoaderTool,
          definition: liveDef,
          dynamicDescription: cached?.scopeMeta?.get(toolName)?.hasDynamicDescription === true,
        });
        const origDesc = typeof description === 'string' && description.length > 0
          ? description
          : governor.originalDescriptionOf(toolName, presetId, active[0]?.agent);
        const descChars = codePointLength(origDesc);
        const descTokens = estimateTokens(origDesc);
        const slimEntry = Object.hasOwn(slimState.entries, toolName) ? slimState.entries[toolName] : undefined;
        const slimStatus = slimEntryStatus(slimEntry, hashSourceDescription(origDesc), slimState.maxLength);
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
          state: effectiveState,
          ...((isExempt || isConflictLoaderTool) && state !== 'resident' ? { configuredState: state } : {}),
          summary: summaryFor(toolName, description, catalogSummaries, undefined),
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
          active: deferredActive,
          loaded: active.some(item => item.loaded.has(toolName)),
          visibleSessions: offeredSessions,
          callSessions,
          rate: offeredSessions !== null && offeredSessions > 0 ? callSessions / offeredSessions : null,
        });
      }
      const rowByName = new Map(rows.map(entry => [entry.name, entry]));
      const clusters = clustersWithFrequency(rows.map(row => row.name), scan.frequency).map(cluster => ({
        ...cluster,
        hint: clusterHintOf(cluster.id),
        tools: cluster.tools.map(item => {
          const row = rowByName.get(item.name);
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
      const slimRows = rows.filter(row => row.state === 'slim' && !row.upstream && row.slimStatus === 'ready');
      const slimSavedCharsTotal = slimRows.reduce((sum, row) => sum + row.slimSavedChars, 0);
      const residentChars = rows
        .filter(row => (row.state === 'resident' || row.state === 'slim') && !row.upstream)
        .reduce((sum, row) => sum + Math.max(0, row.chars - (row.state === 'slim' && row.slimStatus === 'ready' ? row.slimSavedChars : 0)), 0);
      const deferredChars = rows.filter(row => row.state === 'deferred' && !row.upstream).reduce((sum, row) => sum + row.chars, 0);
      const disabledChars = rows.filter(row => row.state === 'disabled').reduce((sum, row) => sum + row.chars, 0);
      const upstreamChars = rows.filter(row => row.upstream && row.state !== 'disabled').reduce((sum, row) => sum + row.chars, 0);
      const totalChars = rows.reduce((sum, row) => sum + row.chars, 0);
      // Keep baseline `totalTokens` anchored to raw tool definitions so a slim
      // rewrite that costs more tokens than the original never inflates the denominator.
      const totalTokens = rows.reduce((sum, row) => sum + row.tokens, 0);
      const slimSavedTokensTotal = slimRows.reduce((sum, row) => sum + Math.max(0, row.slimSavedTokens), 0);
      const residentTokens = rows
        .filter(row => (row.state === 'resident' || row.state === 'slim') && !row.upstream)
        .reduce((sum, row) => sum + Math.max(0, row.tokens - (row.state === 'slim' && row.slimStatus === 'ready' ? row.slimSavedTokens : 0)), 0);
      const deferredTokens = rows.filter(row => row.state === 'deferred' && !row.upstream).reduce((sum, row) => sum + row.tokens, 0);
      const disabledTokens = rows.filter(row => row.state === 'disabled').reduce((sum, row) => sum + row.tokens, 0);
      const upstreamTokens = rows.filter(row => row.upstream && row.state !== 'disabled').reduce((sum, row) => sum + row.tokens, 0);
      const isPtcPreset = active[0]?.view === 'ptc' || cached?.isPtc === true;
      const deferredPreviewRows = rows.filter(row => row.state === 'deferred' && !row.upstream && !row.stale);
      const summaryMap = {};
      for (const row of rows) {
        if (row.state !== 'deferred') continue;
        const scannedDesc = scan.descriptions !== undefined && Object.hasOwn(scan.descriptions, row.name)
          ? scan.descriptions[row.name]
          : undefined;
        const description = cached?.toolMap?.get(row.name)?.description ?? scannedDesc ?? '';
        const text = summaryFor(row.name, description, catalogSummaries, summaryState.entries);
        if (text.length > 0) setOwn(summaryMap, row.name, text);
      }
      const catalog = pp.mode === 'governance'
        ? catalogText({
            clusters: buildClusters(deferredPreviewRows.map(row => row.name)).map(cluster => ({ ...cluster })),
            summaries: summaryMap,
            clusterHints: summaryState.clusters,
            ptc: isPtcPreset,
          })
        : '';
      const isStalePreset = !registryIds.has(presetId) && configuredIds.includes(presetId);
      const conflicts = isStalePreset ? [] : conflictsOf(visibleToolsForConflicts(cached, liveGlobal, activeVisible, upstream));
      const presetManaged = [...cap.managedTools].sort();
      const catalogWarnings = pp.mode === 'governance'
        ? [...new Set(active.filter(state => state.mode === 'governance' && !state.skipped && governor.catalogFor(state).length > 0).map(state => state.catalogMissingWarning).filter(Boolean))]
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
        ].map(redactText),
      });
    }

    const liveActive = [...governor.agentStates.values()];
    const activeMainAgents = liveActive.filter(state => !isSubagent(state.agent)).length;
    const staleSlimNames = [];
    for (const [name, entry] of Object.entries(slimState.entries ?? {})) {
      const origDesc = governor.originalDescriptionOf(name);
      if (origDesc.length > 0 && slimEntryStatus(entry, hashSourceDescription(origDesc), slimState.maxLength) === 'stale') {
        staleSlimNames.push(name);
      }
    }
    return {
      ok: true,
      generatedAt: new Date().toISOString(),
      profile: { name: profileContext?.name ?? null, dir: profileContext?.dir ?? null, policyPath: policyFile },
      config: {
        schemaVersion: policy.schemaVersion,
        updatedAt: policy.updatedAt ?? null,
        exists: policyState.exists,
        corrupt: policyState.corrupt,
        readable: policyState.readable !== false,
      },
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
        warnings: slimState.warnings.map(redactText),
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
      warnings: [
        ...runtime.getDegraded(),
        ...policyState.warnings,
        ...(policyState.corrupt && policyState.readable !== false ? ['配置文件损坏或版本不兼容，当前为零干预'] : []),
      ].map(redactText),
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

  return {
    getScanCache: () => scanCache,
    ensureScan,
    presetList,
    presetUpstreamSet,
    snapshot,
  };
}
