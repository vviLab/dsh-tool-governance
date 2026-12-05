/**
 * Environment scan: tool inventory with serialized definition size, plus
 * session-history frequency. Read-only; never changes a tool set.
 * @module tool-governance/core/scan
 */
import { buildClusters } from './clusters.js';

/**
 * Serialized size of one tool's model-facing definition.
 * @param {object} definition - registered tool.
 * @returns {number} character count.
 */
export function definitionChars(definition) {
  try {
    return JSON.stringify({
      name: definition.name,
      description: definition.description ?? '',
      parameters: definition.parameters ?? {},
    }).length;
  } catch {
    return 0;
  }
}

/**
 * Describe the registered tools of one view.
 * @param {readonly object[]} definitions - tool definitions.
 * @returns {{ tools: Array<{ name: string, chars: number, description: string }>, names: Set<string> }}
 */
export function describeTools(definitions) {
  const tools = [];
  const names = new Set();
  for (const definition of definitions) {
    if (typeof definition?.name !== 'string') continue;
    names.add(definition.name);
    tools.push({
      name: definition.name,
      chars: definitionChars(definition),
      description: typeof definition.description === 'string' ? definition.description : '',
    });
  }
  tools.sort((a, b) => a.name.localeCompare(b.name));
  return { tools, names };
}

/**
 * Cluster current tool names and attach frequency rows.
 * @param {readonly string[]} names - tool names.
 * @param {Record<string, { visibleSessions: number, callSessions: number }>} [frequency] - history rows.
 * @returns {Array<{ id: string, name: string, builtin: boolean, tools: Array<{ name: string, visibleSessions: number|null, callSessions: number|null, rate: number|null }> }>}
 */
export function clustersWithFrequency(names, frequency) {
  return buildClusters(names).map(cluster => ({
    ...cluster,
    tools: cluster.tools.map(name => {
      // `Object.hasOwn`: a tool named `constructor`/`toString` must not read a
      // native function off the prototype and yield a NaN rate.
      const row = frequency !== undefined && Object.hasOwn(frequency, name) ? frequency[name] : undefined;
      if (row === undefined || row.visibleSessions === 0) {
        return { name, visibleSessions: row?.visibleSessions ?? null, callSessions: row?.callSessions ?? null, rate: null };
      }
      return { name, visibleSessions: row.visibleSessions, callSessions: row.callSessions, rate: row.callSessions / row.visibleSessions };
    }),
  }));
}
