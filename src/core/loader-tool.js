/**
 * `tg_load_tools`: the on-demand loader shared by native calls and PTC program
 * bindings. Supports partial success (v1.44): valid targets load even when
 * another requested name is rejected.
 * @module tool-governance/core/loader-tool
 */
import { LOADER_TOOL, RESERVED_TOOL } from './config.js';
import { MAX_LOAD_BATCH, MAX_NAME_LENGTH, capAvailable, expandLoadRequest } from './policy.js';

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
export function createLoaderTool({ agentState, applyAgent, environment, record, collectGuidance, ptc = false }) {
  const description = ptc === true
    ? `Unlock folded tools from the "On-Demand Tool Catalog" system prompt section. Inside ${RESERVED_TOOL}, unlocked bindings take effect on the next ${RESERVED_TOOL} turn (not in the current step), so batch-load needed tools in one call. Follow any returned \`guidance\` in subsequent calls.`
    : 'Unlock folded tools from the "On-Demand Tool Catalog" system prompt section. Batch-load needed tools in one call before invoking them (do not call folded tools in parallel in the same turn); follow any returned `guidance` in subsequent calls.';
  return {
    name: LOADER_TOOL,
    host: 'independent',
    description,
    parameters: {
      type: 'object',
      properties: {
        names: {
          type: 'array',
          items: { type: 'string', maxLength: MAX_NAME_LENGTH },
          description: `Preferred. Target tool names to unlock (max ${MAX_LOAD_BATCH} per batch).`,
        },
        clusters: {
          type: 'array',
          items: { type: 'string', maxLength: MAX_NAME_LENGTH },
          description: 'Cluster IDs to expand only when multiple paired tools in a cluster are needed (uncapped).',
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
      const guidance = typeof collectGuidance === 'function' ? await collectGuidance(state, result.targets) : [];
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
      return {
        card: {
          title: 'Load on-demand tools',
          subtitle: [...names, ...clusters].join(', '),
        },
      };
    },
  };
}

export { RESERVED_TOOL };
