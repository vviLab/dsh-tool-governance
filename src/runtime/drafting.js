/**
 * AI drafting controller: route resolution, catalog listing, bounded streaming
 * JSON execution with concurrency limit, disconnect/dispose cancellation, and
 * empty-reply thinking-off retry.
 * @module tool-governance/runtime/drafting
 */
import { setOwn } from '../core/config.js';
import { buildClusters, clusterIdOf } from '../core/clusters.js';
import { DEFAULT_DRAFT_LANGUAGE, draftLanguageList, isDraftLanguage } from '../core/draft.js';
import {
  DEFAULT_SLIM_MAX_LENGTH,
  normalizeDescription,
  resolveSlimMaxLength,
  slimDraftPrompt,
  slimShrinkPrompt,
} from '../core/slim.js';
import {
  CLUSTER_HINT_MAX_LENGTH,
  DEFAULT_LENGTH_TIER,
  LENGTH_TIERS,
  SUMMARY_MAX_LENGTH,
  codePointLength,
  isLengthTier,
  lengthTierList,
  normalizeSummary,
  summaryDraftPrompt,
  truncateCodePoints,
} from '../core/summaries.js';
import { httpError, service } from './host-tools.js';

const DRAFT_ATTEMPT_TIMEOUT_MS = 45_000;
const DEFAULT_MAX_CONCURRENT_DRAFTS = 3;

/** Strip unpaired UTF-16 surrogates that models may emit via JSON escapes. */
function stripUnpairedSurrogates(text) {
  return Array.from(String(text))
    .filter(char => {
      const code = char.codePointAt(0) ?? 0;
      return code < 0xD800 || code > 0xDFFF;
    })
    .join('');
}

/** Combine an internal AbortController with optional external AbortSignals. */
function linkAbortSignals(controller, signals) {
  const cleanups = [];
  for (const sig of signals) {
    if (sig === undefined || sig === null) continue;
    if (sig.aborted) {
      controller.abort(sig.reason);
      return () => {};
    }
    const onAbort = () => controller.abort(sig.reason);
    sig.addEventListener('abort', onAbort, { once: true });
    cleanups.push(() => sig.removeEventListener('abort', onAbort));
  }
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

/**
 * Create the drafting service shared by summary and slim-description endpoints.
 * @param {object} deps - runtime dependencies.
 */
export function createDraftingService({
  ctx,
  config,
  draftAux,
  getDraftState,
  logger = () => {},
  pluginSignal,
  maxConcurrent = DEFAULT_MAX_CONCURRENT_DRAFTS,
}) {
  let activeDrafts = 0;

  /**
   * Apply the host's auxiliary-model control selector via `llm.prepareCall()`,
   * bypassing it on forced `reasoningEffort: 'off'` retries and falling back
   * to plain `llm.stream()` only on non-abort validation failures.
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
      } catch (error) {
        if (signal?.aborted === true) throw error;
        logger(`draft prepareCall fell back to plain stream: ${error?.message ?? error}`);
      }
    }
    return llm.stream({ ...controls, ...payload });
  }

  /**
   * Execute one bounded JSON-object drafting pass with timeout, external
   * disconnect/dispose cancellation, empty-body thinking-off retry, and strict
   * JSON object parsing.
   */
  async function runJsonDraftPass({
    selection,
    system,
    payload,
    outputBudget,
    purpose,
    signal: callerSignal,
  }) {
    const llm = service(ctx, 'llm');
    const attempt = async (reasoningEffort) => {
      if (pluginSignal?.aborted || callerSignal?.aborted) {
        throw new Error('model stream aborted: request cancelled');
      }
      const controller = new AbortController();
      const unlink = linkAbortSignals(controller, [pluginSignal, callerSignal]);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, DRAFT_ATTEMPT_TIMEOUT_MS);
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
          purpose,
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
              throw new Error(
                timedOut
                  ? 'model stream aborted: the reply did not finish within 45 s'
                  : (pluginSignal?.aborted || callerSignal?.aborted
                      ? 'model stream aborted: request cancelled'
                      : 'model stream aborted: the reply did not finish within 45 s'),
              );
            }
          }
        }
      } finally {
        clearTimeout(timer);
        unlink();
      }
      return { text, finish, reasoningChars };
    };

    let { text, finish, reasoningChars } = await attempt(undefined);
    if (text.trim().length === 0 && !pluginSignal?.aborted && !callerSignal?.aborted) {
      try {
        const retry = await attempt('off');
        if (retry.text.trim().length > 0) ({ text, finish, reasoningChars } = retry);
      } catch {
        // Keep original diagnostic.
      }
    }

    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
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
      const chars = Array.from(text).length;
      const where = finish === 'max-tokens'
        ? `reply stopped at ${outputBudget} output tokens (finish=max-tokens, reasoning ${reasoningChars} chars, text ${chars} chars)`
        : `reply carried ${chars} chars of text and ${reasoningChars} chars of reasoning (finish=${finish})`;
      const head = trimmed.length === 0 ? '' : `; head=${JSON.stringify(trimmed.slice(0, 120))}`;
      throw new Error(`model reply contained no JSON object: ${where}${head}`);
    }
    let parsed;
    try {
      parsed = JSON.parse(text.slice(start, end + 1));
    } catch (error) {
      throw new Error(`model reply is not valid JSON: ${error?.message ?? error}`);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`model reply is not a JSON object: received ${Array.isArray(parsed) ? 'array' : typeof parsed}`);
    }
    return parsed;
  }

  /** Enforce process-wide concurrency ceiling on LLM drafting requests. */
  async function withConcurrencySlot(fn) {
    if (activeDrafts >= maxConcurrent) {
      throw httpError(429, `too many concurrent drafting requests (limit ${maxConcurrent}); wait for the active draft to finish`);
    }
    activeDrafts += 1;
    try {
      return await fn();
    } finally {
      activeDrafts -= 1;
    }
  }

  async function draftSlimDescriptions(
    selection,
    items,
    maxLength = DEFAULT_SLIM_MAX_LENGTH,
    language = DEFAULT_DRAFT_LANGUAGE,
    { signal } = {},
  ) {
    return withConcurrencySlot(async () => {
      const cap = resolveSlimMaxLength(maxLength).maxLength;
      const system = slimDraftPrompt(cap, { language });
      const payload = items.map(item => ({
        name: item.name,
        description: truncateCodePoints(item.description ?? '', 4000),
      }));
      const outputBudget = Math.min(4000, Math.max(800, items.length * Math.ceil(cap * 1.4)));
      const parsed = await runJsonDraftPass({
        selection,
        system,
        payload,
        outputBudget,
        purpose: 'tool-governance-slim',
        signal,
      });
      const wanted = new Set(items.map(item => item.name));
      const drafts = {};
      for (const [name, value] of Object.entries(parsed)) {
        if (!wanted.has(name) || typeof value !== 'string') continue;
        const cleaned = normalizeDescription(stripUnpairedSurrogates(value));
        if (cleaned.length > 0) setOwn(drafts, name, cleaned);
      }

      const oversized = Object.entries(drafts).filter(([, text]) => codePointLength(text) > cap);
      if (oversized.length > 0 && !pluginSignal?.aborted && !signal?.aborted) {
        try {
          const shrinkSystem = slimShrinkPrompt(cap, { language });
          const shrinkPayload = oversized.map(([name, draft]) => ({
            name,
            currentChars: codePointLength(draft),
            maxChars: cap,
            draft,
          }));
          const shrinkBudget = Math.min(4000, Math.max(800, oversized.length * Math.ceil(cap * 1.4)));
          const shrunk = await runJsonDraftPass({
            selection,
            system: shrinkSystem,
            payload: shrinkPayload,
            outputBudget: shrinkBudget,
            purpose: 'tool-governance-slim',
            signal,
          });
          for (const [name, prev] of oversized) {
            if (!Object.hasOwn(shrunk, name) || typeof shrunk[name] !== 'string') continue;
            const next = normalizeDescription(stripUnpairedSurrogates(shrunk[name]));
            if (next.length === 0) continue;
            if (codePointLength(next) <= cap || codePointLength(next) < codePointLength(prev)) {
              setOwn(drafts, name, next);
            }
          }
        } catch (error) {
          logger(`slim shrink pass skipped: ${error?.message ?? error}`);
        }
      }
      return drafts;
    });
  }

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
      signal,
    } = {},
  ) {
    return withConcurrencySlot(async () => {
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
      const outputBudget = effectiveIncludeHints ? Math.round(spec.maxTokens * 1.5) : spec.maxTokens;
      const parsed = await runJsonDraftPass({
        selection,
        system,
        payload,
        outputBudget,
        purpose: 'tool-governance-summaries',
        signal,
      });

      const sanitizeText = (value, max) => {
        const summary = typeof value === 'string' ? normalizeSummary(value).replace(/[。．.、,，；;!！?？]+$/u, '') : '';
        const clean = stripUnpairedSurrogates(summary);
        return clean.length > 0 ? truncateCodePoints(clean, max) : '';
      };
      const toolMap = effectiveIncludeHints && parsed?.tools !== null && typeof parsed?.tools === 'object' && !Array.isArray(parsed?.tools)
        ? parsed.tools
        : parsed;
      const drafts = {};
      for (const item of items) {
        const rawValue = toolMap !== null && typeof toolMap === 'object' && Object.hasOwn(toolMap, item.name)
          ? toolMap[item.name]
          : undefined;
        const clean = sanitizeText(rawValue, SUMMARY_MAX_LENGTH);
        if (clean.length > 0) setOwn(drafts, item.name, clean);
      }
      const draftedClusters = {};
      if (effectiveIncludeHints && parsed?.clusters !== null && typeof parsed?.clusters === 'object' && !Array.isArray(parsed?.clusters)) {
        for (const cluster of clusters) {
          if (!eligibleHintClusters.has(cluster.id)) continue;
          const rawHint = Object.hasOwn(parsed.clusters, cluster.id) ? parsed.clusters[cluster.id] : undefined;
          const clean = sanitizeText(rawHint, CLUSTER_HINT_MAX_LENGTH);
          if (clean.length > 0) setOwn(draftedClusters, cluster.id, clean);
        }
      }
      return { drafts, clusterHints: draftedClusters };
    });
  }

  async function draftPlan() {
    const draftState = getDraftState();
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
          auxRoute = await draftAux.resolve(profileSelection, pluginSignal);
        } catch (error) {
          logger(`auxiliary draft route resolution failed: ${error?.message ?? error}`);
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
    const lengthTier = isLengthTier(draftState.lengthTier) ? draftState.lengthTier : DEFAULT_LENGTH_TIER;
    const tiers = lengthTierList();
    const language = isDraftLanguage(draftState.language) ? draftState.language : DEFAULT_DRAFT_LANGUAGE;
    const languages = draftLanguageList();
    if (!hasLlm) return { enabled: false, source: source ?? 'none', reason: 'llm service unavailable', lengthTier, tiers, language, languages };
    if (selection === undefined) return { enabled: false, source: source ?? 'none', reason: 'no default model selected in this profile', lengthTier, tiers, language, languages };
    const plan = { enabled: true, provider: selection.provider, model: selection.model, source, lengthTier, tiers, language, languages };
    if (typeof configure === 'function') {
      Object.defineProperty(plan, 'configure', { value: configure, enumerable: false });
    }
    return plan;
  }

  function draftSelection(plan) {
    return {
      provider: plan.provider,
      model: plan.model,
      ...(typeof plan.configure === 'function' ? { configure: plan.configure } : {}),
    };
  }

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

  return {
    draftPlan,
    draftSelection,
    draftCatalog,
    draftSlimDescriptions,
    draftSummaries,
  };
}
