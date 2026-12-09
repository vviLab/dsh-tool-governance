/**
 * Built-in tool clusters and auto-clustering for tools outside them.
 *
 * The eleven clusters follow the built-in cluster table in docs/spec.md. A tool missing from every built-in
 * cluster joins `mcp:<server>`, `<prefix>_`, or a single-tool cluster.
 * @module tool-governance/core/clusters
 */

/** Built-in clusters, in display order; `core` first. */
export const BASE_CLUSTERS = Object.freeze([
  {
    id: 'core',
    name: '核心高频常驻候选',
    catalogName: '核心文件与命令',
    catalogNameEn: 'Core Files & Shell',
    hint: '读写文件、执行命令或检索网页等核心操作',
    hintEn: 'read/write files, run commands, or search web',
    tools: ['bash', 'read', 'skill', 'compress', 'edit', 'write', 'ask_user_question', 'web_search', 'read_image', 'web_fetch', 'grep', 'glob'],
  },
  {
    id: 'multi-agent',
    name: '多代理与工作流',
    catalogNameEn: 'Multi-Agent & Workflow',
    hint: '拆分子任务并行执行、派生子代理或编排工作流',
    hintEn: 'split subtasks in parallel, spawn subagents, or orchestrate workflows',
    tools: ['workflow', 'subagent', 'subagent_fork', 'list_agents', 'wait_agent', 'list_subagent_models', 'send_message'],
  },
  {
    id: 'visual',
    name: '可视化与展示',
    catalogNameEn: 'Visual & Presentation',
    hint: '渲染可视化图表、打开侧栏或展示产物',
    hintEn: 'render charts, open sidebar, or present artifacts',
    tools: ['visualize', 'sidebar_open', 'present'],
  },
  {
    id: 'pdf',
    name: 'PDF 解析',
    catalogNameEn: 'PDF Parsing',
    hint: '分块读取或后台解析 PDF 文档',
    hintEn: 'read PDF chunks or parse PDF documents asynchronously',
    tools: ['read_pdf', 'async_parse_pdf'],
  },
  {
    id: 'context-ops',
    name: '上下文与缓存运维',
    catalogNameEn: 'Context & Cache Ops',
    hint: '排查提示缓存、检索上下文或解压历史内容',
    hintEn: 'inspect prompt cache, search context, or decompress history',
    tools: ['acp_status', 'decompress', 'acp_cache', 'acp_read_original_image', 'search_context'],
  },
  {
    id: 'schedule',
    name: '定时调度',
    catalogNameEn: 'Scheduled Tasks',
    hint: '创建、查看或管理定时提醒任务',
    hintEn: 'create, view, or edit scheduled tasks',
    tools: ['schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view'],
  },
  {
    id: 'plugin-diag',
    name: '插件与框架诊断',
    catalogNameEn: 'Plugin & Runtime Diagnostics',
    hint: '管理插件或排查 Cordis 框架状态',
    hintEn: 'manage plugins or inspect Cordis runtime state',
    tools: ['plugin_manager', 'cordis_inspect'],
  },
  {
    id: 'goals',
    name: '目标与待办',
    catalogNameEn: 'Goals & Todos',
    hint: '创建、更新或查询长期目标与待办清单',
    hintEn: 'create, update, or query goals and todos',
    tools: ['update_goal', 'todo_write', 'create_goal', 'get_goal'],
  },
  {
    id: 'worktree',
    name: 'Worktree 与 Patch',
    catalogNameEn: 'Worktree & Patch',
    hint: '应用补丁或切换 Git worktree 工作目录',
    hintEn: 'apply patches or switch Git worktree directories',
    tools: ['apply_patch', 'enter_worktree', 'exit_worktree'],
  },
  {
    id: 'maid',
    name: '文件落点 Maid',
    catalogNameEn: 'File Placement (Maid)',
    hint: '按工作区规范落盘或巡检文件归属',
    hintEn: 'place files by workspace rules or audit file ownership',
    tools: ['maid_put', 'maid_audit', 'maid_opt_out'],
  },
  {
    id: 'jobs',
    name: '后台任务 Jobs',
    catalogNameEn: 'Background Jobs',
    hint: '查看输出、列举或取消后台异步任务',
    hintEn: 'inspect output, list, or kill background jobs',
    tools: ['job_output', 'job_kill', 'job_list'],
  },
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
  const mcp = /^mcp__([^_]+(?:_[^_]+)*)__/.exec(name);
  if (mcp !== null) return `mcp:${mcp[1]}`;
  const prefix = /^([a-z][a-z0-9]*)_/.exec(name);
  if (prefix !== null) return `auto:${prefix[1]}`;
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

/** Built-in default loading hint for a cluster id, or '' for automatic clusters. */
export function clusterHintOf(id, language = 'zh') {
  const builtin = BASE_CLUSTERS.find(cluster => cluster.id === id);
  if (builtin === undefined) return '';
  return language === 'en' ? (builtin.hintEn ?? builtin.hint ?? '') : (builtin.hint ?? '');
}

/**
 * Group tool names into clusters, built-ins first, then automatic ones.
 * @param {readonly string[]} names - current tool names.
 * @returns {Array<{ id: string, name: string, catalogName?: string, catalogNameEn?: string, hint: string, hintEn?: string, tools: string[], builtin: boolean }>}
 */
export function buildClusters(names) {
  const buckets = new Map();
  for (const name of names) {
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
