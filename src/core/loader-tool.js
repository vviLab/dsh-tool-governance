/**
 * `tg_load_tools`: the on-demand loader shared by native calls and PTC program
 * bindings. Supports partial success (v1.44): valid targets load even when
 * another requested name is rejected.
 * @module tool-governance/core/loader-tool
 */
import { LOADER_TOOL, RESERVED_TOOL } from './config.js';
import { MAX_NAME_LENGTH, capAvailable, expandLoadRequest } from './policy.js';

const RESULT_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    loaded: { type: 'array', items: { type: 'string' } },
    alreadyLoaded: { type: 'array', items: { type: 'string' } },
    rejected: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          reason: { type: 'string', enum: ['unknown', 'disabled', 'reserved', 'batch_limit', 'empty_request', 'invalid', 'failed'] },
          message: { type: 'string' },
          suggestions: { type: 'array', items: { type: 'string' } },
        },
        required: ['name', 'reason'],
        additionalProperties: false,
      },
    },
    available: { type: 'array', items: { type: 'string' } },
    availableClusters: { type: 'array', items: { type: 'string' } },
    availableTruncated: { type: 'boolean' },
    guidance: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          section: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['section', 'text'],
        additionalProperties: false,
      },
    },
  },
  required: ['ok', 'loaded', 'alreadyLoaded', 'rejected', 'available'],
  additionalProperties: false,
});

const EMPTY = Object.freeze({ ok: false, loaded: [], alreadyLoaded: [], rejected: [], available: [] });

/** Render the canonical value as compact JSON. */
function render(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value) }];
}

/**
 * Build the loader definition.
 * @param {object} input - runtime hooks.
 * @param {(agent: object) => object | undefined} input.agentState - per-Agent governance state.
 * @param {(state: object) => void} input.applyAgent - reapply the mask after a load.
 * @param {(state: object) => { existing: Set<string>, loadable?: Set<string>, disabled: Set<string>, clusters: Array<{ id: string, tools: string[] }> }} input.environment - live environment for one Agent.
 * @param {(state: object, names: string[]) => void} input.record - persist the loaded set for fallback recovery.
 * @param {(state: object, names: string[]) => Array<{ section: string, text: string }>} [input.collectGuidance] - retrieve once-per-session withdrawn static guidance for newly loaded tools.
 * @param {boolean} [input.ptc] - true when registered for a PTC root (`run_code` program bindings).
 * @returns {object} registry-ready tool definition.
 */
export function createLoaderTool({ agentState, applyAgent, environment, record, collectGuidance, ptc = false, language = 'zh' }) {
  const isEn = language === 'en';
  const description = isEn
    ? (ptc === true
        ? `Load folded tools listed in the "On-Demand Tool Catalog" system prompt section: prefer passing target tool names (\`names\`, up to 20 per batch) for precision, and pass cluster ids (\`clusters\`, exempt from the 20-item cap) only when a task requires multiple paired tools in one cluster; provide at least one. Inside ${RESERVED_TOOL}, unlocked bindings take effect on the next ${RESERVED_TOOL} turn (not in the current step), so batch-load needed tools together. Follow any returned \`guidance\` in subsequent calls.`
        : 'Load folded tools listed in the "On-Demand Tool Catalog" system prompt section: prefer passing target tool names (`names`, up to 20 per batch) for precision, and pass cluster ids (`clusters`, exempt from the 20-item cap) only when a task requires multiple paired tools in one cluster; provide at least one. Unlocked tools can be called immediately; follow any returned `guidance` in subsequent calls.')
    : (ptc === true
        ? `按需加载系统提示「按需加载工具目录」中列出的已折叠工具：优先传入目标工具名（names，单批最多 20 项）精准加载，仅当任务确需同一簇内整套配套能力时再传工具簇标识（clusters，整簇展开不受 20 项限制），至少提供一项。在 ${RESERVED_TOOL} 内解锁后，新工具绑定将在下一轮 ${RESERVED_TOOL} 生效（当前步不可直接调用）；建议一次批量解锁本次任务所需工具以减少 SDK 声明重复追加。若回执包含 guidance，表示该工具的使用规范，后续调用须遵循。`
        : '按需加载系统提示「按需加载工具目录」中列出的已折叠工具：优先传入目标工具名（names，单批最多 20 项）精准加载，仅当任务确需同一簇内整套配套能力时再传工具簇标识（clusters，整簇展开不受 20 项限制），至少提供一项。加载成功后即可直接调用对应工具；若回执包含 guidance，表示该工具的使用规范，后续调用须遵循。');
  return {
    name: LOADER_TOOL,
    description,
    parameters: {
      type: 'object',
      properties: {
        names: {
          type: 'array',
          items: { type: 'string', maxLength: MAX_NAME_LENGTH },
          description: isEn
            ? 'Preferred: specific tool names to unlock (up to 20 per batch; provide at least one of names or clusters)'
            : '优先使用：要精准解锁的目标工具名（单批最多 20 项，与 clusters 至少提供一项）',
        },
        clusters: {
          type: 'array',
          items: { type: 'string', maxLength: MAX_NAME_LENGTH },
          description: isEn
            ? 'Use only when multiple paired tools in a cluster are needed: cluster ids to expand (no 20-item cap; provide at least one of names or clusters)'
            : '仅当确需整套配套能力时使用：要解锁的工具簇标识（整簇展开不受 20 项限制，与 names 至少提供一项）',
        },
      },
      additionalProperties: false,
    },
    output: { schema: RESULT_SCHEMA, render },
    async execute(args) {
      const exec = arguments[1];
      const agent = exec?.agent;
      if (agent === undefined) return { ...EMPTY };
      const state = agentState(agent);
      if (state === undefined) return { ...EMPTY };
      if (state.mode !== 'governance' || state.skipped === true) {
        return {
          ok: false,
          loaded: [],
          alreadyLoaded: [],
          rejected: [{ name: LOADER_TOOL, reason: 'disabled' }],
          available: [],
        };
      }
      const env = environment(state);
      const result = expandLoadRequest({
        names: args?.names,
        clusters: args?.clusters,
        clusterList: env.clusters,
        existing: env.existing,
        loadable: env.loadable,
        disabled: env.disabled,
        loaded: state.loaded,
      });
      if (result.targets.length === 0) {
        const emptyResp = {
          ok: result.ok,
          loaded: [],
          alreadyLoaded: result.alreadyLoaded,
          rejected: result.rejected,
          available: result.available,
        };
        if (result.availableClusters !== undefined) emptyResp.availableClusters = result.availableClusters;
        if (result.availableTruncated === true) emptyResp.availableTruncated = true;
        return emptyResp;
      }
      for (const name of result.targets) state.loaded.add(name);
      /** Undo the optimistic load and describe what is still available. */
      const rollback = () => {
        for (const name of result.targets) state.loaded.delete(name);
        const fallbackAvailable = [...(env.loadable ?? [])]
          .filter(name => name !== RESERVED_TOOL && name !== LOADER_TOOL && !env.disabled.has(name) && !state.loaded.has(name))
          .sort();
        const capped = capAvailable(fallbackAvailable, env.clusters);
        const failedResp = {
          ok: false,
          loaded: [],
          alreadyLoaded: result.alreadyLoaded,
          rejected: [...result.rejected, ...result.targets.map(name => ({ name, reason: 'failed' }))],
          available: capped.available,
        };
        if (capped.availableClusters !== undefined) failedResp.availableClusters = capped.availableClusters;
        if (capped.availableTruncated === true) failedResp.availableTruncated = true;
        return failedResp;
      };
      let applied;
      try {
        applied = applyAgent(state);
      } catch {
        // A throw is a failed mask just like `false`: roll back the optimistic
        // `loaded` mutation so a retry can apply the batch again.
        return rollback();
      }
      if (applied === false) return rollback();
      record(state, result.targets);
      const guidance = typeof collectGuidance === 'function' ? collectGuidance(state, result.targets) : [];
      const response = {
        ok: result.ok,
        loaded: result.loaded,
        alreadyLoaded: result.alreadyLoaded,
        rejected: result.rejected,
        available: result.ok ? [] : result.available.filter(name => !state.loaded.has(name)),
      };
      if (!result.ok && result.availableClusters !== undefined) response.availableClusters = result.availableClusters;
      if (!result.ok && result.availableTruncated === true) response.availableTruncated = true;
      if (Array.isArray(guidance) && guidance.length > 0) response.guidance = guidance;
      return response;
    },
    presentCall(args) {
      const names = Array.isArray(args?.names) ? args.names : [];
      const clusters = Array.isArray(args?.clusters) ? args.clusters : [];
      return { card: { title: '按需加载工具', subtitle: [...names, ...clusters].join(', ') } };
    },
  };
}

export { RESERVED_TOOL };
