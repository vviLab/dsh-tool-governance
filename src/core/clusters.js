/**
 * Built-in tool clusters and auto-clustering for tools outside them.
 *
 * The eleven clusters follow the built-in cluster table in docs/spec.md. A tool missing from every built-in
 * cluster joins `mcp:<server>`, `<prefix>_`, or a single-tool cluster.
 * @module tool-governance/core/clusters
 */

/** Shared MCP tool naming pattern (`mcp__<server>__<tool>`), consistent with `MCP_LOADER_PATTERN`. */
const MCP_TOOL_RE = /^mcp__((?:(?!__).)+)__(.+)$/;
/** MCP static section loader naming pattern (`mcp:<server>:tools`). */
const MCP_SECTION_LOADER_RE = /^mcp:([^:]+):tools$/;

/**
 * Extract the MCP server name from a tool or loader name when it follows DSH's
 * `mcp__<server>__*` or `mcp:<server>:tools` convention.
 * @param {unknown} name - tool or section name.
 * @returns {string | null} MCP server id, or null.
 */
export function mcpServerOf(name) {
  if (typeof name !== 'string') return null;
  const toolMatch = MCP_TOOL_RE.exec(name);
  if (toolMatch !== null) return toolMatch[1];
  const loaderMatch = MCP_SECTION_LOADER_RE.exec(name);
  if (loaderMatch !== null) return loaderMatch[1];
  return null;
}

/** Deeply freeze a built-in cluster record so callers cannot mutate shared metadata. */
function freezeCluster(cluster) {
  return Object.freeze({
    ...cluster,
    tools: Object.freeze([...cluster.tools]),
  });
}

/** Built-in clusters, in display order; `core` first. */
export const BASE_CLUSTERS = Object.freeze([
  freezeCluster({
    id: 'core',
    name: '核心高频常驻候选',
    catalogName: '核心文件与命令',
    catalogNameEn: 'Core Files & Shell',
    tools: ['bash', 'pwsh', 'read', 'skill', 'compress', 'edit', 'write', 'ask_user_question', 'web_search', 'read_image', 'web_fetch', 'grep', 'glob'],
  }),
  freezeCluster({
    id: 'multi-agent',
    name: '多代理与工作流',
    catalogNameEn: 'Multi-Agent & Workflow',
    tools: ['workflow', 'subagent', 'subagent_fork', 'list_agents', 'wait_agent', 'list_subagent_models', 'send_message'],
  }),
  freezeCluster({
    id: 'visual',
    name: '可视化与展示',
    catalogNameEn: 'Visual & Presentation',
    tools: ['visualize', 'sidebar_open', 'present'],
  }),
  freezeCluster({
    id: 'pdf',
    name: 'PDF 解析',
    catalogNameEn: 'PDF Parsing',
    tools: ['read_pdf', 'async_parse_pdf'],
  }),
  freezeCluster({
    id: 'context-ops',
    name: '上下文与缓存运维',
    catalogNameEn: 'Context & Cache Ops',
    tools: ['acp_status', 'decompress', 'acp_cache', 'acp_read_original_image', 'search_context'],
  }),
  freezeCluster({
    id: 'schedule',
    name: '定时调度',
    catalogNameEn: 'Scheduled Tasks',
    tools: ['schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view'],
  }),
  freezeCluster({
    id: 'plugin-diag',
    name: '插件与框架诊断',
    catalogNameEn: 'Plugin & Runtime Diagnostics',
    tools: ['plugin_manager', 'cordis_inspect'],
  }),
  freezeCluster({
    id: 'goals',
    name: '目标与待办',
    catalogNameEn: 'Goals & Todos',
    tools: ['update_goal', 'todo_write', 'create_goal', 'get_goal'],
  }),
  freezeCluster({
    id: 'worktree',
    name: 'Worktree 与 Patch',
    catalogNameEn: 'Worktree & Patch',
    tools: ['apply_patch', 'enter_worktree', 'exit_worktree'],
  }),
  freezeCluster({
    id: 'maid',
    name: '文件落点 Maid',
    catalogNameEn: 'File Placement (Maid)',
    tools: ['maid_put', 'maid_audit', 'maid_opt_out'],
  }),
  freezeCluster({
    id: 'jobs',
    name: '后台任务 Jobs',
    catalogNameEn: 'Background Jobs',
    tools: ['job_output', 'job_kill', 'job_list'],
  }),
]);

const BUILTIN_BY_TOOL = new Map();
for (const cluster of BASE_CLUSTERS) {
  for (const tool of cluster.tools) BUILTIN_BY_TOOL.set(tool, cluster.id);
}

/**
 * Cluster id for one tool name.
 * @param {string} name - tool name.
 * @returns {string} built-in or auto cluster id.
 */
export function clusterIdOf(name) {
  const builtin = BUILTIN_BY_TOOL.get(name);
  if (builtin !== undefined) return builtin;
  const server = mcpServerOf(name);
  if (server !== null) return `mcp:${server}`;
  const prefix = /^([A-Za-z][A-Za-z0-9]*)_/.exec(name);
  if (prefix !== null) return `auto:${prefix[1].toLowerCase()}`;
  return `auto:${name}`;
}

/** Display name for a cluster id. */
export function clusterNameOf(id, language = 'zh') {
  const builtin = BASE_CLUSTERS.find(cluster => cluster.id === id);
  if (builtin !== undefined) return language === 'en' ? (builtin.catalogNameEn ?? builtin.name) : builtin.name;
  if (id.startsWith('mcp:')) return `MCP · ${id.slice(4)}`;
  if (id.startsWith('auto:')) return language === 'en' ? `Auto · ${id.slice(5)}` : `自动归簇 · ${id.slice(5)}`;
  return id;
}

/** Default loading hint for a cluster id. All clusters default to empty so hints stay opt-in. */
export function clusterHintOf(_id, _language = 'zh') {
  return '';
}

/**
 * Group tool names into clusters, built-ins first, then automatic ones.
 * @param {readonly string[]} names - current tool names.
 * @returns {Array<{ id: string, name: string, catalogName?: string, catalogNameEn?: string, hint: string, hintEn?: string, tools: string[], builtin: boolean }>}
 */
export function buildClusters(names) {
  const buckets = new Map();
  const seen = new Set();
  for (const name of names) {
    if (typeof name !== 'string' || seen.has(name)) continue;
    seen.add(name);
    const id = clusterIdOf(name);
    let bucket = buckets.get(id);
    if (bucket === undefined) {
      bucket = [];
      buckets.set(id, bucket);
    }
    bucket.push(name);
  }
  const out = [];
  for (const cluster of BASE_CLUSTERS) {
    const tools = buckets.get(cluster.id);
    if (tools === undefined) continue;
    out.push({
      id: cluster.id,
      name: cluster.name,
      catalogName: cluster.catalogName ?? cluster.name,
      catalogNameEn: cluster.catalogNameEn ?? cluster.catalogName ?? cluster.name,
      hint: cluster.hint ?? '',
      hintEn: cluster.hintEn ?? cluster.hint ?? '',
      tools: [...tools].sort(),
      builtin: true,
    });
    buckets.delete(cluster.id);
  }
  const rest = [...buckets.keys()].sort();
  for (const id of rest) {
    out.push({ id, name: clusterNameOf(id, 'zh'), catalogNameEn: clusterNameOf(id, 'en'), hint: '', hintEn: '', tools: buckets.get(id).sort(), builtin: false });
  }
  return out;
}

/**
 * Map every tool to its cluster id.
 * @param {readonly string[]} names - tool names.
 * @returns {Map<string, string>} tool → cluster id.
 */
export function clusterMap(names) {
  const map = new Map();
  for (const name of names) map.set(name, clusterIdOf(name));
  return map;
}
