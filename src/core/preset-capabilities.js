/**
 * Preset capability table loader and matcher for self-managed agent presets
 * (e.g., `claude-code`, `liangshen`).
 *
 * Missing or corrupt files degrade safely to an empty table without throwing.
 * @module tool-governance/core/preset-capabilities
 */
import { readFileSync } from 'node:fs';

const DEFAULT_TABLE_URL = new URL('../data/preset-capabilities.json', import.meta.url);
const VALID_SLIM_MODES = new Set(['allow', 'deny', 'deny-managed', 'deny-all']);

/**
 * Load and validate `preset-capabilities.json`.
 * @param {URL | string} [fileUrl] - optional path or URL override.
 * @returns {{ schemaVersion: number, presets: Record<string, object> }} normalized table.
 */
export function loadPresetCapabilities(fileUrl = DEFAULT_TABLE_URL) {
  try {
    const raw = JSON.parse(readFileSync(fileUrl, 'utf8'));
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return { schemaVersion: 1, presets: {} };
    }
    if (raw.schemaVersion !== 1) {
      return { schemaVersion: 1, presets: {} };
    }
    const rawPresets = raw.presets !== null && typeof raw.presets === 'object' && !Array.isArray(raw.presets)
      ? raw.presets
      : {};
    const presets = {};
    for (const [id, entry] of Object.entries(rawPresets)) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const modules = Array.isArray(entry.modules)
        ? entry.modules.filter(item => typeof item === 'string' && item.trim().length > 0).map(item => item.trim())
        : [];
      const managedTools = Array.isArray(entry.managedTools)
        ? entry.managedTools.filter(item => typeof item === 'string' && item.trim().length > 0).map(item => item.trim())
        : [];
      const slim = typeof entry.slim === 'string' && VALID_SLIM_MODES.has(entry.slim) ? entry.slim : 'allow';
      const promptSelfManaged = entry.promptSelfManaged === true;
      const recommendPassthrough = entry.recommendPassthrough === true;
      const reason = typeof entry.reason === 'string' ? entry.reason : '';
      Object.defineProperty(presets, id, {
        value: { modules, managedTools, slim, promptSelfManaged, recommendPassthrough, reason },
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return { schemaVersion: 1, presets };
  } catch {
    return { schemaVersion: 1, presets: {} };
  }
}

/**
 * Extract plugin/module names from various `agentPresets.inspectCompositions()` shapes.
 * When `compositions` is an array of per-preset inspection records (`{ id, modules }` or
 * `{ presetId, rows }`) and `presetId` is provided, only matching records are inspected.
 * @param {unknown} compositions - value returned by `inspectCompositions`.
 * @param {string} [presetId] - optional preset id filter when inspecting all generations.
 * @param {WeakSet<object>} [visited] - internal cycle guard.
 * @returns {Set<string>} module names.
 */
export function extractCompositionModules(compositions, presetId, visited = new WeakSet()) {
  const out = new Set();
  if (compositions === null || compositions === undefined) return out;
  if (typeof compositions === 'object') {
    if (visited.has(compositions)) return out;
    visited.add(compositions);
  }
  const items = [];
  if (Array.isArray(compositions)) {
    items.push(...compositions);
  } else if (typeof compositions === 'object') {
    if (Array.isArray(compositions.rows)) items.push(...compositions.rows);
    if (Array.isArray(compositions.plugins)) items.push(...compositions.plugins);
    if (Array.isArray(compositions.modules)) items.push(...compositions.modules);
    if (items.length === 0 && typeof compositions[Symbol.iterator] === 'function' && typeof compositions !== 'string') {
      items.push(...compositions);
    }
  }
  for (const item of items) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed.length > 0) out.add(trimmed);
      continue;
    }
    if (item !== null && typeof item === 'object') {
      if (item.disabled === true) continue;
      const itemPresetId = typeof item.presetId === 'string'
        ? item.presetId
        : (typeof item.id === 'string' && (Array.isArray(item.modules) || Array.isArray(item.plugins) || Array.isArray(item.rows)) ? item.id : undefined);
      if (typeof presetId === 'string' && itemPresetId !== undefined && itemPresetId !== presetId) {
        continue;
      }
      const hasNested = Array.isArray(item.modules) || Array.isArray(item.plugins) || Array.isArray(item.rows);
      if (hasNested) {
        if (Array.isArray(item.rows)) {
          for (const sub of extractCompositionModules(item.rows, undefined, visited)) out.add(sub);
        }
        if (Array.isArray(item.modules)) {
          for (const sub of extractCompositionModules(item.modules, undefined, visited)) out.add(sub);
        }
        if (Array.isArray(item.plugins)) {
          for (const sub of extractCompositionModules(item.plugins, undefined, visited)) out.add(sub);
        }
        continue;
      }
      for (const key of ['moduleName', 'name', 'module', 'packageName', 'pluginName', 'id']) {
        const val = item[key];
        if (typeof val === 'string' && val.trim().length > 0) {
          out.add(val.trim());
        }
      }
    }
  }
  return out;
}

/** Whether an observed module specifier matches a configured module token (exact or scoped package). */
function moduleMatches(observed, target) {
  if (observed === target) return true;
  return observed.endsWith(`/${target}`);
}

/**
 * Match a preset capability entry by composition modules first, then by preset id.
 * Merges matched records if both module and id rules apply.
 * @param {{ presets?: Record<string, object> }} table - loaded capability table.
 * @param {{ presetId?: string, modules?: Iterable<string> }} target - preset id and modules.
 * @returns {{
 *   matched: boolean,
 *   managedTools: Set<string>,
 *   denySlimManaged: boolean,
 *   denySlimAll: boolean,
 *   promptSelfManaged: boolean,
 *   recommendPassthrough: boolean,
 *   reason: string,
 * }} resolved capability descriptor.
 */
export function resolvePresetCapability(table, { presetId, modules } = {}) {
  const presets = table?.presets ?? {};
  const moduleSet = new Set();
  for (const mod of modules ?? []) {
    if (typeof mod === 'string' && mod.trim().length > 0) moduleSet.add(mod.trim());
  }

  const hits = [];
  const seenKeys = new Set();

  if (moduleSet.size > 0) {
    for (const [key, entry] of Object.entries(presets)) {
      if ((entry.modules ?? []).some(target => [...moduleSet].some(obs => moduleMatches(obs, target)))) {
        hits.push(entry);
        seenKeys.add(key);
      }
    }
  }

  if (typeof presetId === 'string' && Object.hasOwn(presets, presetId) && !seenKeys.has(presetId)) {
    hits.push(presets[presetId]);
    seenKeys.add(presetId);
  }

  const managedTools = new Set();
  let denySlimManaged = false;
  let denySlimAll = false;
  let promptSelfManaged = false;
  let recommendPassthrough = false;
  const reasons = [];

  for (const entry of hits) {
    for (const tool of entry.managedTools ?? []) managedTools.add(tool);
    if (entry.slim === 'deny' || entry.slim === 'deny-managed') denySlimManaged = true;
    if (entry.slim === 'deny-all') {
      denySlimManaged = true;
      denySlimAll = true;
    }
    if (entry.promptSelfManaged === true) promptSelfManaged = true;
    if (entry.recommendPassthrough === true) recommendPassthrough = true;
    if (typeof entry.reason === 'string' && entry.reason.length > 0 && !reasons.includes(entry.reason)) {
      reasons.push(entry.reason);
    }
  }

  return {
    matched: hits.length > 0,
    managedTools,
    denySlimManaged,
    denySlimAll,
    promptSelfManaged,
    recommendPassthrough,
    reason: reasons.join('；'),
  };
}
