/**
 * Authenticated HTTP API routes (`/api/plugins/tool-governance/*`) with
 * serialized per-file write transactions, corrupt/unreadable 409 guards,
 * client disconnect cancellation for AI drafting, and redacted errors.
 * @module tool-governance/runtime/http-api
 */
import {
  normalizePolicy,
  presetPolicy,
  setOwn,
  validatePresetBody,
  withPreset,
  writePolicy,
} from '../core/config.js';
import {
  draftLanguageList,
  isDraftLanguage,
  normalizeRoute,
  readDraftRoute,
  writeDraftRoute,
} from '../core/draft.js';
import { isConflictLoader } from '../core/policy.js';
import {
  MAX_SLIM_MAX_LENGTH,
  MIN_SLIM_MAX_LENGTH,
  SLIM_DRAFT_BATCH,
  hashSourceDescription,
  normalizeDescription,
  readSlimDescriptions,
  resolveSlimMaxLength,
  slimEntryStatus,
  validateSlimDescription,
  writeSlimDescriptions,
} from '../core/slim.js';
import {
  CLUSTER_HINT_MAX_LENGTH,
  DEFAULT_LENGTH_TIER,
  LENGTH_TIERS,
  SUMMARY_MAX_LENGTH,
  codePointLength,
  isLengthTier,
  isValidClusterId,
  isValidToolName,
  lengthTierList,
  normalizeSummary,
  readSummaries,
  truncateCodePoints,
  writeSummaries,
} from '../core/summaries.js';
import { fileExists } from './file-tx.js';
import {
  definitionOf,
  hasDynamicDescription,
  httpError,
  readJsonBody,
  redactError,
  redactText,
  sendError,
  sendJson,
  service,
  slimEligibilityOf,
} from './host-tools.js';

/** Wire HTTP response premature close into an AbortController for long LLM drafting streams. */
function requestAbortScope(res) {
  const controller = new AbortController();
  const onClose = () => {
    if (res?.writableEnded !== true) controller.abort();
  };
  if (typeof res?.on === 'function') res.on('close', onClose);
  const cleanup = () => {
    if (typeof res?.off === 'function') res.off('close', onClose);
    else if (typeof res?.removeListener === 'function') res.removeListener('close', onClose);
  };
  return { signal: controller.signal, cleanup };
}

/**
 * Create the authenticated HTTP request handler for `/api/plugins/tool-governance/*`.
 * @param {object} deps - runtime services and state bridges.
 */
export function createHttpHandler({
  ctx,
  routePath,
  tools,
  capabilities,
  files,
  fileTx,
  governor,
  snapshots,
  drafting,
  runtime,
}) {
  const { canScan, canPresets } = capabilities;
  const { policyFile, summariesFile, slimFile, draftFile } = files;

  /** Enforce text-before-enable gate for `slim` in `governance` mode. */
  async function validatePresetSlimGate(presetId, nextPreset) {
    if (nextPreset?.mode !== 'governance') return;
    const slimToolEntries = Object.entries(nextPreset.tools ?? {}).filter(([, st]) => st === 'slim');
    if (slimToolEntries.length === 0) return;
    const slimState = readSlimDescriptions(slimFile);
    runtime.setSlimState(slimState);
    if (canPresets && governor.warm.get(presetId) === undefined) {
      await governor.ensureWarm(presetId).catch(() => {});
    }
    const activePresetAgents = governor.agentsOfPreset(presetId);
    const cap = governor.capabilityForPreset(presetId, activePresetAgents[0]?.agent?.ctx);
    const exemptSet = new Set([
      ...cap.managedTools,
      ...activePresetAgents.flatMap(state => [...(state.ownLayer ?? [])]),
    ]);
    const cached = governor.warmOf(presetId);
    const liveGlobal = governor.globalNames() ?? new Set();
    const upstreamSet = snapshots.presetUpstreamSet(cached, liveGlobal, activePresetAgents);
    const slimErrors = [];
    for (const [toolName] of slimToolEntries) {
      const liveDef = (activePresetAgents[0] !== undefined ? definitionOf(tools, activePresetAgents[0].agent, toolName) : undefined)
        ?? definitionOf(tools, undefined, toolName);
      const elig = slimEligibilityOf(toolName, {
        exempt: exemptSet.has(toolName) || cap.denySlimAll === true,
        upstream: upstreamSet.has(toolName),
        conflictLoader: isConflictLoader(toolName),
        definition: liveDef,
        dynamicDescription: cached?.scopeMeta?.get(toolName)?.hasDynamicDescription === true,
      });
      if (!elig.eligible) {
        slimErrors.push(`tool "${toolName}" is not eligible for slim (${elig.reason})`);
        continue;
      }
      const origDesc = governor.originalDescriptionOf(toolName, presetId, activePresetAgents[0]?.agent);
      const entry = Object.hasOwn(slimState.entries, toolName) ? slimState.entries[toolName] : undefined;
      const st = slimEntryStatus(entry, hashSourceDescription(origDesc), slimState.maxLength);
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

  /** Persist one preset policy after validation, serialized under the policy file lock. */
  async function savePreset(presetId, body) {
    const problems = validatePresetBody(body);
    if (problems.length > 0) throw httpError(400, problems.join('; '));
    const singlePresets = {};
    setOwn(singlePresets, presetId, body);
    const normalized = normalizePolicy({ schemaVersion: 1, presets: singlePresets });
    if (normalized.corrupt) throw httpError(400, 'invalid preset policy');
    const nextPreset = normalized.policy.presets[presetId];
    await validatePresetSlimGate(presetId, nextPreset);

    return fileTx.withLock('policy', () => {
      runtime.refreshPolicyIfNeeded();
      const policyState = runtime.getPolicyState();
      if (policyState.exists === true && policyState.readable === false) {
        throw httpError(409, 'policy file exists but is not readable; refusing to overwrite');
      }
      const next = withPreset(runtime.getPolicy(), presetId, nextPreset);
      const backup = fileTx.backupFile(policyFile, 'policy');
      if (backup !== true && fileExists(policyFile)) {
        throw httpError(500, 'policy file exists but cannot be backed up; refusing to overwrite');
      }
      let written;
      try {
        written = writePolicy(policyFile, next);
      } catch (error) {
        throw httpError(500, `policy write failed: ${redactError(error)}`);
      }
      runtime.adoptWrittenPolicy(written, normalized.warnings);
      if (!runtime.isDisposed()) {
        for (const state of governor.agentStates.values()) governor.syncAgentLoader(state);
        for (const state of governor.agentsOfPreset(presetId)) governor.applyAgent(state);
      }
      return { preset: presetPolicy(written, presetId), backup };
    });
  }

  /** Remove tools that no longer exist, or the entry of a deleted preset. */
  async function cleanStale(presetId, known) {
    if (known && canPresets) await governor.ensureWarm(presetId).catch(() => {});
    return fileTx.withLock('policy', () => {
      runtime.refreshPolicyIfNeeded();
      const policyState = runtime.getPolicyState();
      if (policyState.exists === true && (policyState.readable === false || policyState.corrupt === true)) {
        throw httpError(409, 'policy file exists but is unreadable, corrupt, or newer than supported; refusing to overwrite');
      }
      const policy = runtime.getPolicy();
      if (!known) {
        const presets = { ...(policy.presets ?? {}) };
        if (Object.hasOwn(presets, presetId)) delete presets[presetId];
        const next = { ...policy, presets };
        const backup = fileTx.backupFile(policyFile, 'policy');
        if (backup !== true && fileExists(policyFile)) {
          throw httpError(500, 'policy file exists but cannot be backed up; refusing to overwrite');
        }
        let written;
        try {
          written = writePolicy(policyFile, next);
        } catch (error) {
          throw httpError(500, `policy write failed: ${redactError(error)}`);
        }
        runtime.adoptWrittenPolicy(written, []);
        governor.pruneWarm(presetId);
        if (!runtime.isDisposed()) {
          for (const state of governor.agentStates.values()) governor.syncAgentLoader(state);
          for (const state of governor.agentsOfPreset(presetId)) governor.applyAgent(state, true);
        }
        return { removed: 1, backup };
      }
      const knownNames = governor.knownNamesFor(presetId);
      const cached = governor.warm.get(presetId);
      const authoritative = cached === undefined
        ? (governor.globalNames()?.size ?? 0) > 0 && !canPresets
        : cached.scopeComplete === true;
      if (!authoritative) return { removed: 0, skipped: 'no-authoritative-view' };
      const pp = presetPolicy(policy, presetId);
      const toolsNext = {};
      for (const [toolName, value] of Object.entries(pp.tools)) {
        if (knownNames.has(toolName)) setOwn(toolsNext, toolName, value);
      }
      const removed = Object.keys(pp.tools).length - Object.keys(toolsNext).length;
      if (removed === 0) return { removed: 0, backup: false };
      const next = withPreset(policy, presetId, { ...pp, tools: toolsNext });
      const backup = fileTx.backupFile(policyFile, 'policy');
      if (backup !== true && fileExists(policyFile)) {
        throw httpError(500, 'policy file exists but cannot be backed up; refusing to overwrite');
      }
      let written;
      try {
        written = writePolicy(policyFile, next);
      } catch (error) {
        throw httpError(500, `policy write failed: ${redactError(error)}`);
      }
      runtime.adoptWrittenPolicy(written, []);
      if (!runtime.isDisposed()) {
        for (const state of governor.agentStates.values()) governor.syncAgentLoader(state);
        for (const state of governor.agentsOfPreset(presetId)) governor.applyAgent(state);
      }
      return { removed, backup };
    });
  }

  /** Helper that parses JSON bodies and translates 413/400 consistently. */
  async function parseBodyOrReply(req, res) {
    try {
      return { ok: true, body: await readJsonBody(req) };
    } catch (error) {
      sendError(res, error?.httpStatus ?? 400, error?.message ?? String(error));
      return { ok: false, body: undefined };
    }
  }

  return async function handleRequest(req, res) {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const tail = url.pathname.slice(routePath.length) || '/';

      if (tail === '/state' && req.method === 'GET') {
        return sendJson(res, 200, await snapshots.snapshot());
      }

      if (tail === '/summaries' && req.method === 'GET') {
        const latestSummaries = readSummaries(summariesFile);
        runtime.setSummaryState(latestSummaries);
        return sendJson(res, 200, {
          file: redactText(summariesFile),
          entries: latestSummaries.entries,
          clusters: latestSummaries.clusters,
          warnings: latestSummaries.warnings.map(redactText),
          corrupt: latestSummaries.corrupt,
          exists: latestSummaries.exists === true,
          draft: { ...(await drafting.draftPlan()), options: await drafting.draftCatalog() },
        });
      }

      if (tail === '/summaries' && req.method === 'PUT') {
        const parsed = await parseBodyOrReply(req, res);
        if (!parsed.ok) return;
        const body = parsed.body;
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
        return fileTx.withLock('summaries', () => {
          const current = readSummaries(summariesFile);
          runtime.setSummaryState(current);
          if (current.exists === true && (current.readable === false || current.corrupt === true)) {
            return sendError(res, 409, 'summaries file exists but is unreadable, corrupt, or newer than supported; refusing to overwrite');
          }
          const nextEntries = { ...current.entries };
          for (const [name, value] of Object.entries(submitted ?? {})) {
            const text = value.trim();
            if (text.length === 0) delete nextEntries[name];
            else setOwn(nextEntries, name, value);
          }
          for (const name of remove ?? []) {
            if (Object.hasOwn(nextEntries, name)) delete nextEntries[name];
          }
          const nextClusters = { ...current.clusters };
          for (const [clusterId, value] of Object.entries(submittedClusters ?? {})) {
            const text = value.trim();
            if (text.length === 0) delete nextClusters[clusterId];
            else setOwn(nextClusters, clusterId, value);
          }
          for (const clusterId of removeClusters ?? []) {
            if (Object.hasOwn(nextClusters, clusterId)) delete nextClusters[clusterId];
          }
          const backup = fileTx.backupFile(summariesFile, 'summaries');
          if (backup !== true && fileExists(summariesFile)) {
            return sendError(res, 500, 'summaries file exists but cannot be backed up; refusing to overwrite');
          }
          const result = writeSummaries(summariesFile, nextEntries, nextClusters);
          const refreshed = readSummaries(summariesFile);
          runtime.setSummaryState(refreshed);
          return sendJson(res, 200, {
            ok: true,
            backup,
            count: result.count,
            clusterCount: result.clusterCount,
            entries: refreshed.entries,
            clusters: refreshed.clusters,
            warnings: refreshed.warnings.map(redactText),
          });
        });
      }

      if (tail === '/draft-tier' && req.method === 'PUT') {
        const parsed = await parseBodyOrReply(req, res);
        if (!parsed.ok) return;
        const tier = parsed.body?.lengthTier;
        if (!isLengthTier(tier)) {
          return sendError(res, 400, `lengthTier must be one of ${lengthTierList().map(spec => spec.id).join(', ')}`);
        }
        return fileTx.withLock('draft', async () => {
          const current = readDraftRoute(draftFile);
          runtime.setDraftState(current);
          if (current.exists === true && (current.readable === false || current.corrupt === true)) {
            return sendError(res, 409, 'draft route file exists but is unreadable, corrupt, or newer than supported; refusing to overwrite');
          }
          const backup = fileTx.backupFile(draftFile, 'draft route');
          if (backup !== true && fileExists(draftFile)) {
            return sendError(res, 500, 'draft route file exists but cannot be backed up; refusing to overwrite');
          }
          writeDraftRoute(draftFile, current.route, tier, current.language);
          runtime.setDraftState(readDraftRoute(draftFile));
          const spec = LENGTH_TIERS[tier];
          return sendJson(res, 200, {
            ok: true,
            lengthTier: tier,
            spec: { id: spec.id, label: spec.label, max: spec.max, batch: spec.batch, maxTokens: spec.maxTokens, descriptionChars: spec.descriptionChars },
            backup,
            draft: await drafting.draftPlan(),
          });
        });
      }

      if (tail === '/draft-language' && req.method === 'PUT') {
        const parsed = await parseBodyOrReply(req, res);
        if (!parsed.ok) return;
        const language = parsed.body?.language;
        if (!isDraftLanguage(language)) {
          return sendError(res, 400, `language must be one of ${draftLanguageList().map(item => item.id).join(', ')}`);
        }
        return fileTx.withLock('draft', async () => {
          const current = readDraftRoute(draftFile);
          runtime.setDraftState(current);
          if (current.exists === true && (current.readable === false || current.corrupt === true)) {
            return sendError(res, 409, 'draft route file exists but is unreadable, corrupt, or newer than supported; refusing to overwrite');
          }
          const backup = fileTx.backupFile(draftFile, 'draft route');
          if (backup !== true && fileExists(draftFile)) {
            return sendError(res, 500, 'draft route file exists but cannot be backed up; refusing to overwrite');
          }
          writeDraftRoute(draftFile, current.route, current.lengthTier, language);
          runtime.setDraftState(readDraftRoute(draftFile));
          return sendJson(res, 200, {
            ok: true,
            language,
            backup,
            draft: await drafting.draftPlan(),
          });
        });
      }

      if (tail === '/draft-route' && req.method === 'PUT') {
        const parsed = await parseBodyOrReply(req, res);
        if (!parsed.ok) return;
        const body = parsed.body;
        if (body?.reset === true) {
          return fileTx.withLock('draft', async () => {
            const current = readDraftRoute(draftFile);
            runtime.setDraftState(current);
            if (current.exists === true && (current.readable === false || current.corrupt === true)) {
              return sendError(res, 409, 'draft route file exists but is unreadable, corrupt, or newer than supported; refusing to overwrite');
            }
            const backup = fileTx.backupFile(draftFile, 'draft route');
            if (backup !== true && fileExists(draftFile)) {
              return sendError(res, 500, 'draft route file exists but cannot be backed up; refusing to overwrite');
            }
            writeDraftRoute(draftFile, null, current.lengthTier, current.language);
            runtime.setDraftState(readDraftRoute(draftFile));
            return sendJson(res, 200, { ok: true, reset: true, backup, draft: await drafting.draftPlan() });
          });
        }
        const route = normalizeRoute(body);
        if (route === undefined) return sendError(res, 400, 'body must provide non-empty provider and model strings');
        const llm = service(ctx, 'llm');
        if (llm !== undefined && typeof llm.isModelInCatalog === 'function') {
          try {
            const available = await llm.isModelInCatalog(route.provider, route.model);
            if (available !== true) {
              return sendError(res, 400, `model ${route.provider}/${route.model} is not available in this profile`);
            }
          } catch (error) {
            return sendError(res, 400, `cannot verify model ${route.provider}/${route.model}: ${redactError(error)}`);
          }
        } else {
          const catalog = await drafting.draftCatalog();
          const listed = catalog.groups.some(group =>
            group.id === route.provider && group.models.some(model => model.id === route.model));
          if (!listed) {
            return sendError(res, 400, `model ${route.provider}/${route.model} is not advertised by any provider`);
          }
        }
        return fileTx.withLock('draft', async () => {
          const current = readDraftRoute(draftFile);
          runtime.setDraftState(current);
          if (current.exists === true && (current.readable === false || current.corrupt === true)) {
            return sendError(res, 409, 'draft route file exists but is unreadable, corrupt, or newer than supported; refusing to overwrite');
          }
          const backup = fileTx.backupFile(draftFile, 'draft route');
          if (backup !== true && fileExists(draftFile)) {
            return sendError(res, 500, 'draft route file exists but cannot be backed up; refusing to overwrite');
          }
          writeDraftRoute(draftFile, route, current.lengthTier, current.language);
          runtime.setDraftState(readDraftRoute(draftFile));
          return sendJson(res, 200, { ok: true, route, backup, draft: await drafting.draftPlan() });
        });
      }

      if (tail === '/slim-descriptions' && req.method === 'GET') {
        const slimState = readSlimDescriptions(slimFile);
        runtime.setSlimState(slimState);
        return sendJson(res, 200, {
          ok: true,
          maxLength: slimState.maxLength,
          minLength: MIN_SLIM_MAX_LENGTH,
          maxAllowedLength: MAX_SLIM_MAX_LENGTH,
          entries: slimState.entries,
          warnings: slimState.warnings.map(redactText),
          readable: slimState.readable,
          corrupt: slimState.corrupt,
        });
      }

      if (tail === '/slim-descriptions' && req.method === 'PUT') {
        const parsed = await parseBodyOrReply(req, res);
        if (!parsed.ok) return;
        const body = parsed.body;
        if (body === null || typeof body !== 'object' || Array.isArray(body)) {
          return sendError(res, 400, 'body must be an object');
        }
        if (body.entries !== undefined && (body.entries === null || typeof body.entries !== 'object' || Array.isArray(body.entries))) {
          return sendError(res, 400, 'entries must be an object');
        }
        const presetId = typeof body.preset === 'string' && body.preset.length > 0 ? body.preset : undefined;
        // Perform async warm-up/scan BEFORE entering the serialized read-modify-write lock.
        if (body.entries !== undefined) {
          if (presetId !== undefined && canPresets) await governor.ensureWarm(presetId).catch(() => {});
          if (snapshots.getScanCache() === undefined && canScan) await snapshots.ensureScan().catch(() => {});
        }
        return fileTx.withLock('slim', () => {
          const current = readSlimDescriptions(slimFile);
          runtime.setSlimState(current);
          if (current.exists === true && (current.readable === false || current.corrupt === true)) {
            return sendError(res, 409, 'slim descriptions file exists but is unreadable, corrupt, or newer than supported; refusing to overwrite');
          }
          let nextMaxLength = current.maxLength;
          if (body.maxLength !== undefined) {
            const cap = resolveSlimMaxLength(body.maxLength);
            if (!cap.valid) {
              return sendError(res, 400, `maxLength must be an integer between ${MIN_SLIM_MAX_LENGTH} and ${MAX_SLIM_MAX_LENGTH}`);
            }
            nextMaxLength = cap.maxLength;
          }
          const nextEntries = { ...current.entries };
          if (body.entries !== undefined) {
            const presetAgent = presetId !== undefined ? governor.agentsOfPreset(presetId)[0]?.agent : undefined;
            for (const [toolName, value] of Object.entries(body.entries)) {
              if (!isValidToolName(toolName)) return sendError(res, 400, `invalid tool name ${JSON.stringify(toolName)}`);
              if (value === null || value === '') {
                if (Object.hasOwn(nextEntries, toolName)) delete nextEntries[toolName];
                continue;
              }
              if (typeof value !== 'string') return sendError(res, 400, `slim description for "${toolName}" must be a string`);
              const cleaned = normalizeDescription(value);
              if (cleaned.length === 0) {
                if (Object.hasOwn(nextEntries, toolName)) delete nextEntries[toolName];
                continue;
              }
              if (governor.isDynamicDescriptionTool(toolName, presetId, presetAgent)) {
                return sendError(res, 400, `tool "${toolName}" has a dynamic description getter and cannot be slimmed`);
              }
              const problem = validateSlimDescription(cleaned, nextMaxLength);
              if (problem !== null) return sendError(res, 400, `${toolName}: ${problem}`);
              const origDesc = governor.originalDescriptionOf(toolName, presetId, presetAgent);
              if (origDesc.length === 0) {
                return sendError(res, 400, `no original description is available for tool "${toolName}"`);
              }
              setOwn(nextEntries, toolName, {
                description: cleaned,
                sourceHash: hashSourceDescription(origDesc),
              });
            }
          }
          const backup = fileTx.backupFile(slimFile, 'slim descriptions');
          if (backup !== true && fileExists(slimFile)) {
            return sendError(res, 500, 'slim descriptions file exists but cannot be backed up; refusing to overwrite');
          }
          writeSlimDescriptions(slimFile, { maxLength: nextMaxLength, entries: nextEntries });
          const refreshed = readSlimDescriptions(slimFile);
          runtime.setSlimState(refreshed);
          return sendJson(res, 200, {
            ok: true,
            backup,
            maxLength: refreshed.maxLength,
            entries: refreshed.entries,
            warnings: refreshed.warnings.map(redactText),
          });
        });
      }

      if (tail === '/slim-descriptions/draft' && req.method === 'POST') {
        const parsed = await parseBodyOrReply(req, res);
        if (!parsed.ok) return;
        const body = parsed.body;
        const requested = Array.isArray(body?.names)
          ? [...new Set(body.names.filter(name => typeof name === 'string' && name.length > 0))]
          : [];
        if (requested.length === 0) return sendError(res, 400, 'names must be a non-empty array of tool names');
        if (requested.length > SLIM_DRAFT_BATCH) {
          return sendError(res, 400, `at most ${SLIM_DRAFT_BATCH} tools can be drafted per slim request`);
        }
        const presetId = typeof body?.preset === 'string' && body.preset.length > 0 ? body.preset : undefined;
        if (presetId !== undefined && canPresets) {
          const registry = await snapshots.presetList();
          if (!registry.some(preset => preset.id === presetId)) {
            return sendError(res, 400, `unknown preset ${presetId}`);
          }
        }
        const plan = await drafting.draftPlan();
        if (plan.enabled !== true) return sendJson(res, 501, { ok: false, reason: plan.reason, draft: plan });
        const draftLanguage = body?.language !== undefined ? body.language : plan.language;
        if (!isDraftLanguage(draftLanguage)) {
          return sendError(res, 400, `language must be one of ${draftLanguageList().map(item => item.id).join(', ')}`);
        }
        const slimState = runtime.getSlimState();
        const capRes = body?.maxLength !== undefined ? resolveSlimMaxLength(body.maxLength) : { maxLength: slimState.maxLength, valid: true };
        if (!capRes.valid) {
          return sendError(res, 400, `maxLength must be an integer between ${MIN_SLIM_MAX_LENGTH} and ${MAX_SLIM_MAX_LENGTH}`);
        }
        if (presetId !== undefined && canPresets) await governor.ensureWarm(presetId).catch(() => {});
        if (snapshots.getScanCache() === undefined && canScan) await snapshots.ensureScan().catch(() => {});
        const presetAgent = presetId !== undefined ? governor.agentsOfPreset(presetId)[0]?.agent : undefined;
        const items = [];
        for (const toolName of requested) {
          if (governor.isDynamicDescriptionTool(toolName, presetId, presetAgent)) continue;
          const description = governor.originalDescriptionOf(toolName, presetId, presetAgent);
          if (description.length > 0) items.push({ name: toolName, description });
        }
        if (items.length === 0) return sendError(res, 400, 'no static description is available for the requested tools');
        const abortScope = requestAbortScope(res);
        try {
          const drafts = await drafting.draftSlimDescriptions(
            drafting.draftSelection(plan),
            items,
            capRes.maxLength,
            draftLanguage,
            { signal: abortScope.signal },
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
          const status = error?.httpStatus ?? 502;
          return sendError(res, status, `slim drafting failed: ${redactError(error)}`);
        } finally {
          abortScope.cleanup();
        }
      }

      if (tail === '/summaries/draft' && req.method === 'POST') {
        const parsed = await parseBodyOrReply(req, res);
        if (!parsed.ok) return;
        const body = parsed.body;
        const requested = Array.isArray(body?.names)
          ? [...new Set(body.names.filter(name => typeof name === 'string' && name.length > 0))]
          : [];
        if (requested.length === 0) return sendError(res, 400, 'names must be a non-empty array of tool names');
        const presetId = typeof body?.preset === 'string' && body.preset.length > 0 ? body.preset : undefined;
        if (presetId !== undefined && canPresets) {
          const registry = await snapshots.presetList();
          if (!registry.some(preset => preset.id === presetId)) {
            return sendError(res, 400, `unknown preset ${presetId}`);
          }
        }
        const plan = await drafting.draftPlan();
        const spec = LENGTH_TIERS[plan.lengthTier] ?? LENGTH_TIERS[DEFAULT_LENGTH_TIER];
        if (requested.length > spec.batch) {
          return sendError(res, 400, `at most ${spec.batch} tools can be drafted per request in the ${spec.id} tier`);
        }
        if (plan.enabled !== true) return sendJson(res, 501, { ok: false, reason: plan.reason, draft: plan });
        const draftLanguage = body?.language !== undefined ? body.language : plan.language;
        if (!isDraftLanguage(draftLanguage)) {
          return sendError(res, 400, `language must be one of ${draftLanguageList().map(item => item.id).join(', ')}`);
        }
        if (presetId !== undefined && canPresets) await governor.ensureWarm(presetId).catch(() => {});
        if (snapshots.getScanCache() === undefined && canScan) await snapshots.ensureScan().catch(() => {});
        const scanCache = snapshots.getScanCache();
        const items = [];
        for (const name of requested) {
          const cached = presetId === undefined || !canPresets ? undefined : governor.warmOf(presetId)?.toolMap?.get(name)?.description;
          const scanned = scanCache?.descriptions !== undefined && Object.hasOwn(scanCache.descriptions, name)
            ? scanCache.descriptions[name]
            : undefined;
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
        const effectiveClusterHints = { ...runtime.getSummaryState().clusters };
        for (const [clusterId, value] of Object.entries(body?.clusterHints ?? {})) {
          if (!isValidClusterId(clusterId) || typeof value !== 'string') continue;
          const trimmed = truncateCodePoints(normalizeSummary(value), CLUSTER_HINT_MAX_LENGTH);
          if (trimmed.length === 0) {
            if (Object.hasOwn(effectiveClusterHints, clusterId)) delete effectiveClusterHints[clusterId];
          } else {
            setOwn(effectiveClusterHints, clusterId, trimmed);
          }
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
        const abortScope = requestAbortScope(res);
        try {
          const { drafts, clusterHints } = await drafting.draftSummaries(
            drafting.draftSelection(plan),
            items,
            plan.lengthTier,
            {
              includeClusterHints,
              clusterHints: effectiveClusterHints,
              language: draftLanguage,
              siblingTools,
              ...(Object.keys(clusterToolCounts).length > 0 ? { clusterToolCounts } : {}),
              signal: abortScope.signal,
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
          const status = error?.httpStatus ?? 502;
          return sendError(res, status, `drafting failed: ${redactError(error)}`);
        } finally {
          abortScope.cleanup();
        }
      }

      if (tail === '/initialize' && req.method === 'POST') {
        const parsed = await parseBodyOrReply(req, res);
        if (!parsed.ok) return;
        const submitted = parsed.body?.presets;
        if (submitted === null || typeof submitted !== 'object' || Array.isArray(submitted)) {
          return sendError(res, 400, 'body must provide a presets object');
        }
        const registry = (await snapshots.presetList()).filter(preset => !preset.broken);
        const knownIds = new Set(registry.map(preset => preset.id));
        if (!canPresets && !knownIds.has('standard')) knownIds.add('standard');
        const submittedPresets = {};
        for (const [presetId, entry] of Object.entries(submitted)) {
          if (!knownIds.has(presetId)) return sendError(res, 400, `unknown preset ${presetId}`);
          const problems = validatePresetBody(entry);
          if (problems.length > 0) return sendError(res, 400, `${presetId}: ${problems.join('; ')}`);
          setOwn(submittedPresets, presetId, entry);
        }
        // Validate slim gates for submitted presets prior to acquiring the file lock.
        const preNormalized = normalizePolicy({ schemaVersion: 1, presets: submittedPresets });
        if (preNormalized.corrupt) return sendError(res, 400, preNormalized.warnings.join('; ') || 'invalid preset policies');
        for (const [presetId, nextPreset] of Object.entries(preNormalized.policy.presets ?? {})) {
          try {
            await validatePresetSlimGate(presetId, nextPreset);
          } catch (error) {
            return sendError(res, error?.httpStatus ?? 400, `${presetId}: ${error?.message ?? error}`);
          }
        }
        const txResult = await fileTx.withLock('policy', async () => {
          runtime.refreshPolicyIfNeeded();
          const policyState = runtime.getPolicyState();
          if (policyState.exists === true && policyState.readable === false) {
            return { error: httpError(409, 'policy file exists but is not readable; refusing to overwrite') };
          }
          const preserved = {};
          const existingPresets = runtime.getPolicy().presets ?? {};
          for (const [presetId, entry] of Object.entries(existingPresets)) {
            if (!knownIds.has(presetId) && !Object.hasOwn(submitted, presetId)) {
              setOwn(preserved, presetId, entry);
            }
          }
          const mergedPresets = {};
          for (const [presetId, entry] of Object.entries(preserved)) setOwn(mergedPresets, presetId, entry);
          for (const [presetId, entry] of Object.entries(submittedPresets)) setOwn(mergedPresets, presetId, entry);
          const normalized = normalizePolicy({ schemaVersion: 1, presets: mergedPresets });
          if (normalized.corrupt) {
            return { error: httpError(400, normalized.warnings.join('; ') || 'invalid preset policies') };
          }
          // Validate slim gates for any preserved entries as well.
          for (const presetId of Object.keys(preserved)) {
            const nextPreset = normalized.policy.presets[presetId];
            if (nextPreset === undefined) continue;
            try {
              await validatePresetSlimGate(presetId, nextPreset);
            } catch (error) {
              return { error: httpError(error?.httpStatus ?? 400, `${presetId}: ${error?.message ?? error}`) };
            }
          }
          const backup = fileTx.backupFile(policyFile, 'policy');
          if (backup !== true && fileExists(policyFile)) {
            return { error: httpError(500, 'policy file exists but cannot be backed up; refusing to overwrite') };
          }
          const written = writePolicy(policyFile, { schemaVersion: 1, presets: normalized.policy.presets });
          runtime.adoptWrittenPolicy(written, normalized.warnings);
          return { written, backup, preserved: Object.keys(preserved) };
        });
        if (txResult.error !== undefined) {
          return sendError(res, txResult.error.httpStatus ?? 500, txResult.error.message);
        }
        if (!runtime.isDisposed()) {
          for (const state of governor.agentStates.values()) governor.syncAgentLoader(state);
          if (canPresets) {
            await governor.refreshAllWarm();
          } else {
            for (const state of governor.agentStates.values()) governor.applyAgent(state);
          }
        }
        return sendJson(res, 200, {
          ok: true,
          initialized: true,
          backup: txResult.backup,
          presets: Object.keys(txResult.written.presets ?? {}),
          preserved: txResult.preserved,
          policy: txResult.written,
        });
      }

      if (tail === '/rescan' && req.method === 'POST') {
        const scan = await snapshots.ensureScan(true);
        return sendJson(res, 200, {
          ok: true,
          scan: { at: scan.at, available: scan.history?.available ?? false, sessions: scan.history?.sessions ?? 0 },
        });
      }

      const match = /^\/presets\/([^/]+)(?:\/(clean-stale))?$/.exec(tail);
      if (match !== null) {
        let presetId;
        try {
          presetId = decodeURIComponent(match[1]);
        } catch {
          return sendError(res, 400, 'invalid preset id encoding');
        }
        runtime.refreshPolicyIfNeeded();
        const presets = await snapshots.presetList();
        const known = presets.some(preset => preset.id === presetId) || (!canPresets && presetId === 'standard');
        const configured = Object.hasOwn(runtime.getPolicy().presets ?? {}, presetId);
        if (!known && !(match[2] === 'clean-stale' && configured)) return sendError(res, 404, `unknown preset ${presetId}`);
        if (match[2] === 'clean-stale' && req.method === 'POST') {
          try {
            return sendJson(res, 200, { ok: true, ...(await cleanStale(presetId, known)) });
          } catch (error) {
            return sendError(res, error?.httpStatus ?? 500, redactError(error));
          }
        }
        if (match[2] === undefined && req.method === 'PUT') {
          const parsed = await parseBodyOrReply(req, res);
          if (!parsed.ok) return;
          const body = parsed.body;
          if (body === undefined || body === null || typeof body !== 'object') {
            return sendError(res, 400, 'body must be a preset policy object');
          }
          try {
            return sendJson(res, 200, { ok: true, ...(await savePreset(presetId, body)) });
          } catch (error) {
            return sendError(res, error?.httpStatus ?? 400, redactError(error));
          }
        }
        return sendError(res, 405, 'method not allowed');
      }

      return sendError(res, 404, 'not found');
    } catch (error) {
      return sendError(res, 500, redactError(error));
    }
  };
}
