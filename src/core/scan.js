/**
 * Environment scan: tool inventory with serialized definition size, plus
 * session-history frequency. Read-only; never changes a tool set.
 * @module tool-governance/core/scan
 */
import { buildClusters } from './clusters.js';

/**
 * Heuristic token estimator shared across backend scan and panel previews.
 * Uses 0.3 tok/char for ASCII and 0.6 tok/char for non-ASCII when text is
 * available, falling back to 0.33 tok/char for raw character counts.
 * @param {string | number} input - text or character count.
 * @returns {number} estimated token count.
 */
export function estimateTokens(input) {
  if (typeof input === 'string') {
    let total = 0;
    for (const ch of input) {
      total += ch.codePointAt(0) <= 0x7f ? 0.3 : 0.6;
    }
    return Math.round(total);
  }
  if (typeof input === 'number' && Number.isFinite(input) && input > 0) {
    return Math.round(input * 0.33);
  }
  return 0;
}

/**
 * Safely read a tool's description string even if backed by a throwing getter.
 * @param {object} definition - registered tool.
 * @returns {string} description text, or '' on error/non-string.
 */
function safeDescription(definition) {
  try {
    const desc = definition?.description;
    return typeof desc === 'string' ? desc : '';
  } catch {
    return '';
  }
}

/**
 * Serialize one tool's model-facing definition once for char/token sizing.
 * @param {object} definition - registered tool.
 * @returns {string} serialized JSON, or empty string when not serializable.
 */
function serializeDefinition(definition) {
  try {
    return JSON.stringify({
      name: definition.name,
      description: safeDescription(definition),
      parameters: definition.parameters ?? {},
    });
  } catch {
    return '';
  }
}

/**
 * Serialized size of one tool's model-facing definition.
 * @param {object} definition - registered tool.
 * @returns {number} character count.
 */
export function definitionChars(definition) {
  return serializeDefinition(definition).length;
}

/**
 * Estimated token footprint of one tool's serialized model-facing definition.
 * @param {object} definition - registered tool.
 * @returns {number} estimated token count.
 */
export function definitionTokens(definition) {
  return estimateTokens(serializeDefinition(definition));
}

/**
 * Coerce one persisted session counter. Old or hand-edited frequency tables
 * can contain NaN/negative values; treating them as zero keeps every rate a
 * finite number no larger than 1.
 * @param {unknown} value - raw persisted counter.
 * @returns {number} safe non-negative counter.
 */
export function sessionCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Describe the registered tools of one view.
 * @param {readonly object[]} definitions - tool definitions.
 * @returns {{ tools: Array<{ name: string, chars: number, tokens: number, description: string }>, names: Set<string> }}
 */
export function describeTools(definitions) {
  const byName = new Map();
  const names = new Set();
  for (const definition of definitions ?? []) {
    if (typeof definition?.name !== 'string') continue;
    names.add(definition.name);
    const serialized = serializeDefinition(definition);
    byName.set(definition.name, {
      name: definition.name,
      chars: serialized.length,
      tokens: estimateTokens(serialized),
      description: safeDescription(definition),
    });
  }
  const tools = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { tools, names };
}

/**
 * Cluster current tool names and attach frequency rows.
 * @param {readonly string[]} names - tool names.
 * @param {Record<string, { visibleSessions: number, callSessions: number }>} [frequency] - history rows.
 * @returns {Array<{ id: string, name: string, builtin: boolean, tools: Array<{ name: string, visibleSessions: number|null, callSessions: number|null, rate: number|null }> }>}
 */
export function clustersWithFrequency(names, frequency) {
  const freqObj = frequency !== null && typeof frequency === 'object' ? frequency : undefined;
  return buildClusters(names).map(cluster => ({
    ...cluster,
    tools: cluster.tools.map(name => {
      // `Object.hasOwn`: a tool named `constructor`/`toString` must not read a
      // native function off the prototype and yield a NaN rate.
      const rawRow = freqObj !== undefined && Object.hasOwn(freqObj, name) ? freqObj[name] : undefined;
      const row = rawRow !== null && typeof rawRow === 'object' ? rawRow : undefined;
      // Older frequency tables could count a called-but-never-offered tool
      // only in `callSessions`, which made the rate exceed 100%. Treat the
      // call as proof the tool was available for that session.
      const callSessions = row === undefined ? null : sessionCount(row.callSessions);
      const offeredSessions = row === undefined ? null : Math.max(sessionCount(row.visibleSessions), callSessions);
      if (offeredSessions === null || offeredSessions === 0) {
        return { name, visibleSessions: offeredSessions, callSessions, rate: null };
      }
      return { name, visibleSessions: offeredSessions, callSessions, rate: callSessions / offeredSessions };
    }),
  }));
}
