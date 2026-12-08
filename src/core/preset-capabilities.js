/**
 * Preset capability table loader and matcher for self-managed agent presets
 * (e.g., `claude-code`, `liangshen`).
 *
 * Missing or corrupt files degrade safely to an empty table without throwing.
 * @module tool-governance/core/preset-capabilities
 */
import { readFileSync } from 'node:fs';

const DEFAULT_TABLE_URL = new URL('../data/preset-capabilities.json', import.meta.url);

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
    if (typeof raw.schemaVersion === 'number' && raw.schemaVersion > 1) {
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
      const slim = typeof entry.slim === 'string' ? entry.slim : 'allow';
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
 * When `compositions` is an array of per-preset inspection records (`{ id, modules }`)
 * and `presetId` is provided, only records matching `presetId` are inspected.
 * @param {unknown} compositions - value returned by `inspectCompositions`.
 * @param {string} [presetId] - optional preset id filter when inspecting all generations.
 * @returns {Set<string>} module names.
 */
export function extractCompositionModules(compositions, presetId) {
  const out = new Set();
  if (compositions === null || compositions === undefined) return out;
  const items = Array.isArray(compositions)
    ? compositions
    : Array.isArray(compositions?.plugins)
      ? compositions.plugins
      : Array.isArray(compositions?.modules)
        ? compositions.modules
        : (typeof compositions?.[Symbol.iterator] === 'function' && typeof compositions !== 'string')
          ? [...compositions]
          : [];
  for (const item of items) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed.length > 0) out.add(trimmed);
      continue;
    }
    if (item !== null && typeof item === 'object') {
      if (Array.isArray(item.modules) || Array.isArray(item.plugins)) {
        if (typeof presetId === 'string' && typeof item.id === 'string' && item.id !== presetId) {
          continue;
        }
        const nested = Array.isArray(item.modules) ? item.modules : item.plugins;
        for (const sub of extractCompositionModules(nested)) out.add(sub);
        continue;
      }
      for (const key of ['name', 'module', 'packageName', 'pluginName', 'id']) {
        const val = item[key];
        if (typeof val === 'string' && val.trim().length > 0) {
          out.add(val.trim());
        }
      }
    }
  }
  return out;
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
      if ((entry.modules ?? []).some(mod => moduleSet.has(mod))) {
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
