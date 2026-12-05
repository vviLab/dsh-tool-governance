/**
 * `tg_load_tools`: the on-demand loader shared by native calls and PTC program
 * bindings. Supports partial success (v1.44): valid targets load even when
 * another requested name is rejected.
 * @module tool-governance/core/loader-tool
 */
import { LOADER_TOOL, RESERVED_TOOL } from './config.js';
import { expandLoadRequest } from './policy.js';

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
          reason: { type: 'string', enum: ['unknown', 'disabled', 'reserved'] },
          suggestions: { type: 'array', items: { type: 'string' } },
        },
        required: ['name', 'reason'],
        additionalProperties: false,
      },
    },
    available: { type: 'array', items: { type: 'string' } },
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
 * @returns {object} registry-ready tool definition.
 */
export function createLoaderTool({ agentState, applyAgent, environment, record, collectGuidance }) {
  return {
    name: LOADER_TOOL,
    description: '按需加载已折叠的工具：传入单个工具名（names，单批最多 20 项）或工具簇（clusters，整簇展开不受 20 项限制），把它们的完整定义加入当前会话。支持部分成功，已加载项幂等跳过。',
    parameters: {
      type: 'object',
      properties: {
        names: {
          type: 'array',
          items: { type: 'string' },
          description: '要解锁的工具名（可选，单批最多 20 项，去重后与 clusters 取并集）',
        },
        clusters: {
          type: 'array',
          items: { type: 'string' },
          description: '要解锁的工具簇标识（可选，整簇展开不受 20 项限制）',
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
        return {
          ok: result.ok,
          loaded: [],
          alreadyLoaded: result.alreadyLoaded,
          rejected: result.rejected,
          available: result.available,
        };
      }
      for (const name of result.targets) state.loaded.add(name);
      const applied = applyAgent(state);
      if (applied === false) {
        for (const name of result.targets) state.loaded.delete(name);
        const fallbackAvailable = [...(env.loadable ?? [])]
          .filter(name => name !== RESERVED_TOOL && name !== LOADER_TOOL && !env.disabled.has(name) && !state.loaded.has(name))
          .sort();
        return {
          ok: false,
          loaded: [],
          alreadyLoaded: result.alreadyLoaded,
          rejected: [...result.rejected, ...result.targets.map(name => ({ name, reason: 'disabled' }))],
          available: fallbackAvailable,
        };
      }
      record(state, result.targets);
      const guidance = typeof collectGuidance === 'function' ? collectGuidance(state, result.targets) : [];
      const response = {
        ok: result.ok,
        loaded: result.loaded,
        alreadyLoaded: result.alreadyLoaded,
        rejected: result.rejected,
        available: result.ok ? [] : result.available.filter(name => !state.loaded.has(name)),
      };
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
