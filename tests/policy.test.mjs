import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  MAX_AVAILABLE_HINT,
  MAX_LOAD_BATCH,
  MAX_NAME_LENGTH,
  catalogRetirementText,
  catalogText,
  expandLoadRequest,
  governanceSets,
  hiddenStaticSections,
  isConflictLoader,
  isForkedSubagent,
  isSubagent,
  presetOnlySets,
  resolveCatalogLanguage,
  sectionsForTools,
  shouldGovernAgent,
  summarize,
  summaryFor,
} from '../src/core/policy.js';

const existing = new Set(['bash', 'read', 'workflow', 'mcp__srv__lookup', 'mcp__srv__search']);

test('governanceSets defers only tools absent from the loaded set', () => {
  const sets = governanceSets({
    tools: { workflow: 'deferred', read: 'deferred', bash: 'disabled', ghost: 'deferred' },
    existing,
    upstreamHidden: new Set(['mcp__srv__lookup']),
    presetViewReliable: true,
    loaded: new Set(['read']),
  });
  assert.deepEqual(sets.deferred, ['read', 'workflow']);
  assert.deepEqual(sets.disabled, ['bash']);
  assert.deepEqual(sets.stale, ['ghost']);
  assert.deepEqual([...sets.deny].sort(), ['bash', 'workflow']);
});

test('governanceSets yields to upstream disclosure when asked to defer', () => {
  const sets = governanceSets({
    tools: { 'mcp__srv__lookup': 'deferred', 'mcp__srv__search': 'deferred' },
    existing,
    upstreamHidden: new Set(['mcp__srv__lookup', 'mcp__srv__search']),
    presetViewReliable: true,
    loaded: new Set(),
  });
  assert.deepEqual(sets.upstream, ['mcp__srv__lookup', 'mcp__srv__search']);
  assert.deepEqual([...sets.deny], []);
});

test('governanceSets still denies disabled tools already hidden upstream', () => {
  const sets = governanceSets({
    tools: { 'mcp__srv__lookup': 'disabled' },
    existing,
    upstreamHidden: new Set(['mcp__srv__lookup']),
    presetViewReliable: true,
    loaded: new Set(),
  });
  assert.deepEqual([...sets.deny], ['mcp__srv__lookup']);
});

test('governanceSets never denies the reserved entry or the loader', () => {
  const sets = governanceSets({
    tools: { run_code: 'disabled', tg_load_tools: 'disabled' },
    existing: new Set(['run_code', 'tg_load_tools', 'bash']),
    upstreamHidden: new Set(),
    presetViewReliable: true,
    loaded: new Set(),
  });
  assert.deepEqual([...sets.deny], []);
});

test('governanceSets keeps pinned tools out of deny while leaving them in the deferred catalog', () => {
  const sets = governanceSets({
    tools: { workflow: 'deferred', read: 'deferred' },
    existing,
    upstreamHidden: new Set(),
    presetViewReliable: true,
    loaded: new Set(),
    // `read` rode along in the Agent's last request header while configured
    // deferred: exposure, not an unlock. It must stay exposed (no mid-session
    // fold) without being recorded as loaded.
    pinned: new Set(['read']),
  });
  assert.deepEqual([...sets.deny], ['workflow']);
  assert.deepEqual(sets.deferred, ['read', 'workflow']);
});

test('governanceSets without a pinned set behaves exactly as before', () => {
  const base = { tools: { workflow: 'deferred', read: 'deferred' }, existing, upstreamHidden: new Set(), presetViewReliable: true, loaded: new Set() };
  assert.deepEqual([...governanceSets(base).deny].sort(), ['read', 'workflow']);
  assert.deepEqual([...governanceSets({ ...base, pinned: new Set() }).deny].sort(), ['read', 'workflow']);
  assert.deepEqual([...governanceSets({ ...base, pinned: undefined }).deny].sort(), ['read', 'workflow']);
});

test('governanceSets still denies a pinned tool that is configured disabled', () => {
  const sets = governanceSets({
    tools: { bash: 'disabled' },
    existing,
    upstreamHidden: new Set(),
    presetViewReliable: true,
    loaded: new Set(),
    pinned: new Set(['bash']),
  });
  // `disabled` is a decision, not a fold: a pin must never resurrect it.
  assert.deepEqual([...sets.deny], ['bash']);
});

test('presetOnlySets denies every global tool except kept names and the preset view', () => {
  const sets = presetOnlySets({
    globalNames: new Set(['bash', 'read', 'workflow', 'tg_load_tools', 'run_code', 'maid_put']),
    presetOwn: new Set(['bash']),
    keep: ['read'],
    keepPrefixes: ['maid_'],
  });
  assert.deepEqual([...sets.deny].sort(), ['workflow']);
  assert.deepEqual(sets.kept, ['bash', 'maid_put', 'read']);
});

test('expandLoadRequest applies the valid subset of a partially unknown request', () => {
  const result = expandLoadRequest({
    names: ['read', 'nope'],
    clusters: ['multi-agent'],
    clusterList: [{ id: 'multi-agent', tools: ['workflow', 'subagent'] }],
    existing,
    loadable: new Set(['read', 'workflow']),
    disabled: new Set(),
    loaded: new Set(['read']),
  });
  // Partial success, not all-or-nothing: `read` was already loaded, `workflow`
  // is loadable, and only `nope` / `subagent` are rejected.
  assert.equal(result.ok, false);
  assert.deepEqual(result.loaded, ['workflow']);
  assert.deepEqual(result.alreadyLoaded, ['read']);
  assert.deepEqual(result.rejected, [
    { name: 'nope', reason: 'unknown' },
    { name: 'subagent', reason: 'unknown', suggestions: ['multi-agent'] },
  ]);
});

test('expandLoadRequest rejects disabled and reserved entries', () => {
  const result = expandLoadRequest({
    names: ['bash', 'run_code', 'tg_load_tools'],
    clusterList: [],
    existing: new Set([...existing, 'run_code', 'tg_load_tools']),
    disabled: new Set(['bash']),
    loaded: new Set(),
  });
  assert.deepEqual(result.rejected.map(item => item.reason), ['disabled', 'reserved', 'reserved']);
});

test('expandLoadRequest expands clusters and reports already loaded tools', () => {
  const result = expandLoadRequest({
    names: ['read'],
    clusters: ['multi-agent'],
    clusterList: [{ id: 'multi-agent', tools: ['workflow', 'read'] }],
    existing,
    loadable: new Set(['workflow']),
    disabled: new Set(),
    loaded: new Set(['read']),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.loaded, ['workflow']);
  assert.deepEqual(result.alreadyLoaded, ['read']);
  // v1.44: successful calls omit the full remaining available list to save context.
  assert.deepEqual(result.available, []);
});

test('expandLoadRequest treats resident tools as already present, never as loaded', () => {
  const result = expandLoadRequest({
    names: ['bash', 'apply_patch'],
    clusterList: [],
    existing: new Set([...existing, 'apply_patch']),
    loadable: new Set(['workflow']),
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.loaded, []);
  assert.deepEqual(result.alreadyLoaded, ['apply_patch', 'bash']);
  assert.deepEqual(result.available, []);
});

test('expandLoadRequest rejects a tool the Agent cannot reach even when the preset declares it', () => {
  // `workflow` sits in the cached preset view but not in the Agent's reachable
  // set: loading it would change nothing, so the batch must be refused.
  const result = expandLoadRequest({
    names: ['workflow'],
    clusterList: [],
    existing: new Set(['bash', 'read']),
    loadable: new Set(),
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.rejected, [{ name: 'workflow', reason: 'unknown' }]);
  assert.deepEqual(result.available, []);
});

test('expandLoadRequest rejects a batch over the ceiling with batch_limit', () => {
  const many = Array.from({ length: MAX_LOAD_BATCH + 1 }, (_, index) => `tool_${index}`);
  const result = expandLoadRequest({
    names: many,
    clusterList: [],
    existing: new Set(many),
    loadable: new Set(many),
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.equal(result.ok, false);
  assert.equal(result.loaded.length, 0);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].name, 'names');
  assert.equal(result.rejected[0].reason, 'batch_limit');
  assert.match(result.rejected[0].message, /clusters/);
});

test('expandLoadRequest rejects an empty request with empty_request', () => {
  const result = expandLoadRequest({
    names: [],
    clusters: [],
    clusterList: [{ id: 'pdf', tools: ['read_pdf'] }],
    existing: new Set(['read_pdf']),
    loadable: new Set(['read_pdf']),
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.equal(result.ok, false);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].reason, 'empty_request');
  assert.deepEqual(result.available, ['read_pdf']);
});

test('expandLoadRequest caps available list and exposes availableClusters when loadable exceeds ceiling', () => {
  const many = Array.from({ length: MAX_AVAILABLE_HINT + 10 }, (_, i) => `mcp__big__t_${String(i).padStart(2, '0')}`);
  const result = expandLoadRequest({
    names: ['ghost'],
    clusterList: [{ id: 'mcp:big', tools: many }],
    existing: new Set(many),
    loadable: new Set(many),
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.equal(result.ok, false);
  assert.equal(result.available.length, MAX_AVAILABLE_HINT);
  assert.equal(result.availableTruncated, true);
  assert.deepEqual(result.availableClusters, ['mcp:big']);
});

test('expandLoadRequest supports partial success with close-name suggestions', () => {
  const result = expandLoadRequest({
    names: ['read_pdf', 'parse_pdf'],
    clusterList: [{ id: 'pdf', tools: ['read_pdf', 'async_parse_pdf'] }],
    existing: new Set(['read_pdf', 'async_parse_pdf', 'job_list']),
    loadable: new Set(['read_pdf', 'async_parse_pdf', 'job_list']),
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.loaded, ['read_pdf']);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].name, 'parse_pdf');
  assert.equal(result.rejected[0].reason, 'unknown');
  assert.equal(result.rejected[0].suggestions?.includes('async_parse_pdf'), true);
  assert.deepEqual(result.available, ['async_parse_pdf', 'job_list']);
});

test('expandLoadRequest allows a cluster with more than MAX_LOAD_BATCH tools', () => {
  const bigClusterTools = Array.from({ length: MAX_LOAD_BATCH + 5 }, (_, index) => `mcp__huge__tool_${index}`);
  const result = expandLoadRequest({
    clusters: ['mcp:huge'],
    clusterList: [{ id: 'mcp:huge', tools: bigClusterTools }],
    existing: new Set(bigClusterTools),
    loadable: new Set(bigClusterTools),
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.equal(result.ok, true);
  assert.equal(result.loaded.length, MAX_LOAD_BATCH + 5);
  assert.deepEqual(result.available, []);
});

test('catalogText renders cluster hints only for multi-tool clusters and omits them for single-tool clusters', () => {
  const text = catalogText({
    clusters: [
      { id: 'schedule', name: '定时调度', catalogNameEn: 'Scheduled Tasks', hint: '', tools: ['schedule_create', 'schedule_list'] },
      { id: 'mcp:gh', name: 'MCP · gh', hint: '', tools: ['mcp__gh__list', 'mcp__gh__pr'] },
      { id: 'pdf', name: 'PDF 解析', catalogNameEn: 'PDF Parsing', hint: 'should be omitted', tools: ['read_pdf'] },
    ],
    summaries: {
      schedule_create: '新建并到期投递',
      schedule_list: '列出定时任务',
      mcp__gh__list: '列举仓库',
      mcp__gh__pr: '查看 PR',
      read_pdf: '分块读取 PDF',
    },
    clusterHints: {
      schedule: 'create, view, or edit scheduled tasks',
      'mcp:gh': '需要操作 GitHub 仓库时加载',
      pdf: 'should also be omitted for single-tool cluster',
    },
  });
  assert.match(text, /Prefer `names` for specific tools/);
  assert.doesNotMatch(text, /max 20/);
  assert.match(text, /pass `clusters` only when multiple paired tools in the same cluster are needed/);
  assert.match(text, /Do not call folded tools in parallel with tg_load_tools in the same turn/);
  assert.match(text, /batch-load all needed tools in one tg_load_tools call first/);
  assert.match(text, /Scheduled Tasks \[clusters: schedule\] \(create, view, or edit scheduled tasks\):/);
  assert.match(text, /MCP · gh \[clusters: mcp:gh\] \(需要操作 GitHub 仓库时加载\):/);
  assert.match(text, /PDF Parsing \[clusters: pdf\]: read_pdf — 分块读取 PDF/);
  assert.doesNotMatch(text, /should (?:also )?be omitted/);
});

test('catalogText lists clusters with summaries and never reads the loaded set', () => {
  const first = catalogText({
    clusters: [
      { id: 'core', name: '核心高频常驻候选', catalogName: '核心文件与命令', catalogNameEn: 'Core Files & Shell', hint: '读写文件、执行命令或检索网页等核心操作', hintEn: 'read/write files, run commands, or search web', tools: ['bash'] },
      { id: 'multi-agent', name: '多代理与工作流', catalogNameEn: 'Multi-Agent & Workflow', tools: ['workflow', 'subagent'] },
      { id: 'auto:solo', name: '自动归簇 · solo', tools: ['solo'] },
    ],
    summaries: {
      bash: '执行 shell 命令（返回 stdout）',
      workflow: '运行多代理工作流。',
      solo: '独立工具能力',
    },
  });
  assert.match(first, /^## On-Demand Tool Catalog\n/);
  assert.match(first, /cannot be called until unlocked/);
  assert.match(first, /call them once unlocked/);
  assert.match(first, /Core Files & Shell \[clusters: core\]/);
  assert.doesNotMatch(first, /核心高频常驻候选/);
  assert.match(first, /bash — 执行 shell 命令（返回 stdout）/);
  assert.match(first, /multi-agent/);
  assert.match(first, /workflow — 运行多代理工作流。/);
  assert.match(first, /\n- solo — 独立工具能力$/);
  assert.doesNotMatch(first, /自动归簇 · solo/);
  assert.match(first, /tg_load_tools/);
  const second = catalogText({
    clusters: [
      { id: 'core', name: '核心高频常驻候选', catalogName: '核心文件与命令', catalogNameEn: 'Core Files & Shell', hint: '读写文件、执行命令或检索网页等核心操作', hintEn: 'read/write files, run commands, or search web', tools: ['bash'] },
      { id: 'multi-agent', name: '多代理与工作流', catalogNameEn: 'Multi-Agent & Workflow', tools: ['workflow', 'subagent'] },
      { id: 'auto:solo', name: '自动归簇 · solo', tools: ['solo'] },
    ],
    summaries: {
      bash: '执行 shell 命令（返回 stdout）',
      workflow: '运行多代理工作流。',
      solo: '独立工具能力',
    },
  });
  assert.equal(first, second);
  assert.equal(catalogText({ clusters: [], summaries: {} }), '');
  // Explicit null clusterHints must not throw, and single-tool auto clusters never append a cluster hint.
  const withNullHints = catalogText({
    clusters: [{ id: 'auto:solo', name: '自动归簇 · solo', hint: '独立场景', tools: ['solo'] }],
    summaries: { solo: '执行任务（支持参数）' },
    clusterHints: null,
  });
  assert.match(withNullHints, /\n- solo — 执行任务（支持参数）$/);
  assert.doesNotMatch(withNullHints, /when to use:/);
});

test('catalogText adds next-turn run_code guidance only when ptc is true', () => {
  const input = {
    clusters: [{ id: 'web', name: '网页检索', tools: ['web_fetch'] }],
    summaries: { web_fetch: '抓取网页正文' },
  };
  const nativeText = catalogText(input);
  const ptcText = catalogText({ ...input, ptc: true });
  assert.doesNotMatch(nativeText, /next run_code turn/);
  assert.match(nativeText, /Do not call folded tools in parallel with tg_load_tools/);
  assert.match(ptcText, /call tg_load_tools inside run_code/);
  assert.match(ptcText, /next run_code turn/);
  assert.match(ptcText, /batch-load needed tools together/);
});

test('summarize keeps a first sentence that fits the character budget', () => {
  assert.equal(summarize('First sentence. Second one.'), 'First sentence.');
  assert.equal(summarize('当用户要创建定时任务、计划任务。不要改用 crontab 或 CI。'), '当用户要创建定时任务、计划任务。');
  // No sentence terminator at all: the whole text is one sentence and is kept.
  assert.equal(summarize('Read a file'), 'Read a file');
  assert.equal(summarize('List files'), 'List files');
  assert.equal(summarize('读取文件内容'), '读取文件内容');
  const wide = '中'.repeat(119) + '。';
  assert.equal(summarize(wide), wide);
  assert.equal(summarize(undefined), '');
  assert.equal(summarize('   '), '');
});

test('summarize cuts long text at a word or clause boundary, never mid-token', () => {
  const english = summarize('Submit PDF document parsing as a native background job and immediately return job_id.', 45);
  assert.match(english, /^[A-Za-z].*[A-Za-z]{2}…$/u);
  assert.ok(!/immediatel/u.test(english), english);
  assert.ok(!/\b(and|the|of|to)…$/u.test(english), english);

  const chinese = summarize('把内容写进工作区里声明的目录：按 dir 与没命中时的目录两级裁决，原子写入并记账。', 24);
  assert.ok(chinese.endsWith('…'), chinese);
  assert.ok(!chinese.endsWith('：…'), chinese);
});

test('summarize drops an unbalanced parenthesis instead of printing it half-open', () => {
  const text = summarize('Prompt-cache reconciliation: grand ledger (total input/cached/output, overall hit rate) with every request.', 52);
  const open = (text.match(/[（(]/gu) ?? []).length;
  const close = (text.match(/[）)]/gu) ?? []).length;
  assert.equal(open, close, text);
});

test('summarize returns nothing when no boundary fits the budget', () => {
  assert.equal(summarize('x'.repeat(100), 10), '');
});

test('summaryFor prefers a shipped entry while its description prefix holds', () => {
  const entries = [{ name: 'job_list', prefix: 'List your background jobs', summary: '列出后台任务的 id、类型与状态' }];
  assert.equal(summaryFor('job_list', 'List your background jobs (running and finished) with their ids.', entries), '列出后台任务的 id、类型与状态');
  assert.equal(summaryFor('job_list', 'List scheduled tasks instead.', entries), summarize('List scheduled tasks instead.'));
  assert.equal(summaryFor('job_kill', 'Request cancellation of a running background job.', entries), summarize('Request cancellation of a running background job.'));
  assert.equal(summaryFor('job_list', 'List your background jobs', []), summarize('List your background jobs'));
  assert.equal(summaryFor('job_list', undefined, entries), '');
});

test('shipped summaries are well formed and match their own prefix', () => {
  const table = JSON.parse(readFileSync(new URL('../src/data/summaries.json', import.meta.url), 'utf8'));
  assert.equal(table.schemaVersion, 1);
  assert.ok(Array.isArray(table.entries) && table.entries.length > 0);
  const seen = new Set();
  for (const entry of table.entries) {
    assert.ok(entry.name.length > 0, 'name');
    assert.equal(seen.has(entry.name), false, `duplicate ${entry.name}`);
    seen.add(entry.name);
    assert.ok(entry.prefix.length >= 10, `${entry.name} prefix too short`);
    assert.ok(entry.summary.length > 0 && entry.summary.length <= 60, `${entry.name} summary length`);
    assert.equal(/[（）()]/.test(entry.summary), false, `${entry.name} summary has parentheses`);
    assert.equal(entry.summary.includes(entry.name), false, `${entry.name} summary repeats the tool name`);
  }
});

test('hiddenStaticSections withdraws a group as soon as one member is masked', () => {
  const hidden = hiddenStaticSections(new Set(['bash']));
  assert.equal(hidden.has('tool:bash'), true);
  const jobs = hiddenStaticSections(new Set(['job_output', 'job_kill', 'job_list']));
  assert.equal(jobs.has('tool:jobs'), true);
  assert.equal(jobs.has('tool:goal'), false);
  // A partially masked group is still misleading: the section names tools the
  // Agent cannot call, so it is withdrawn whole.
  const partial = hiddenStaticSections(new Set(['job_kill']));
  assert.equal(partial.has('tool:jobs'), true);
  assert.equal(partial.has('tool:goal'), false);
  // One MCP server's tools live in a static section keyed by server name.
  const mcp = hiddenStaticSections(new Set(['mcp__srv__lookup']));
  assert.equal(mcp.has('mcp:srv:tools'), true);
  const loadedMcp = sectionsForTools(['mcp__srv__lookup']);
  assert.equal(loadedMcp.includes('mcp:srv:tools'), true);
  assert.equal(loadedMcp.includes('mcp:srv'), true);
  // DSH 0.3.0: team:policy is withdrawn when any team_task_* tool is masked.
  const team = hiddenStaticSections(new Set(['team_task_create']));
  assert.equal(team.has('team:policy'), true);
  assert.equal(sectionsForTools(['team_task_create']).includes('team:policy'), true);
  // DSH 0.3.0 eager MCP: hide mcp:<server> only when every tool of that server is masked.
  const partialEager = hiddenStaticSections(
    new Set(['mcp__gh__list']),
    undefined,
    new Set(['mcp__gh__list', 'mcp__gh__create']),
  );
  assert.equal(partialEager.has('mcp:gh'), false);
  assert.equal(partialEager.has('mcp:gh:tools'), true);
  const allEager = hiddenStaticSections(
    new Set(['mcp__gh__list', 'mcp__gh__create']),
    undefined,
    new Set(['mcp__gh__list', 'mcp__gh__create']),
  );
  assert.equal(allEager.has('mcp:gh'), true);
  // DSH 0.3.0 on-demand MCP: active McpToolLoader preserves mcp:<server>:tools and mcp:<server>.
  const onDemandMcp = hiddenStaticSections(
    new Set(['mcp__notion__search']),
    undefined,
    new Set(['mcp__notion__load_tools', 'mcp__notion__search']),
  );
  assert.equal(onDemandMcp.has('mcp:notion:tools'), false);
  assert.equal(onDemandMcp.has('mcp:notion'), false);
  assert.equal(onDemandMcp.has('tool:mcp__notion__search'), true);
  // In preset-only mode, masking the sole on-demand MCP loader withdraws both mcp:<server>:tools and mcp:<server>.
  const presetOnlyMaskedMcp = hiddenStaticSections(
    new Set(['mcp__notion__load_tools']),
    undefined,
    new Set(['mcp__notion__load_tools']),
  );
  assert.equal(presetOnlyMaskedMcp.has('mcp:notion:tools'), true);
  assert.equal(presetOnlyMaskedMcp.has('mcp:notion'), true);
});

test('isSubagent reads the session header without breaking on absence', () => {
  assert.equal(isSubagent({ session: { header: { origin: 'subagent' } } }), true);
  assert.equal(isSubagent({ session: { header: {} } }), false);
  assert.equal(isSubagent({ session: { header: { delegationDepth: 2 } } }), true);
  assert.equal(isSubagent({}), false);
});

test('isForkedSubagent requires a seeded subagent, not just a delegated session', () => {
  const main = { session: { header: {} } };
  const spawn = { session: { header: { origin: 'subagent', isSeeded: false } } };
  const fork = { session: { header: { origin: 'subagent', isSeeded: true } } };
  const legacyFork = { session: { header: { delegationDepth: 1, isSeeded: true } } };
  assert.equal(isForkedSubagent(main), false);
  assert.equal(isForkedSubagent(spawn), false);
  assert.equal(isForkedSubagent(fork), true);
  // Older headers without `origin` still classify by depth, and the seed flag
  // decides whether the child is a fork.
  assert.equal(isForkedSubagent(legacyFork), true);
});

test('shouldGovernAgent covers the two scopes for main, fork and spawn sessions', () => {
  const main = { session: { header: {} } };
  const spawn = { session: { header: { origin: 'subagent' } } };
  const fork = { session: { header: { origin: 'subagent', isSeeded: true } } };
  // The default (`fork-only`) covers the main session and seeded forks, skipping independent spawns.
  assert.equal(shouldGovernAgent(main), true);
  assert.equal(shouldGovernAgent(fork), true);
  assert.equal(shouldGovernAgent(spawn), false);
  assert.equal(shouldGovernAgent(main, 'fork-only'), true);
  assert.equal(shouldGovernAgent(fork, 'fork-only'), true);
  assert.equal(shouldGovernAgent(spawn, 'fork-only'), false);
  // `all` covers every delegated session.
  assert.equal(shouldGovernAgent(main, 'all'), true);
  assert.equal(shouldGovernAgent(fork, 'all'), true);
  assert.equal(shouldGovernAgent(spawn, 'all'), true);
  // An unknown scope falls back to the default (`fork-only`) rather than silently widening.
  assert.equal(shouldGovernAgent(spawn, 'chaos'), false);
  assert.equal(shouldGovernAgent(fork, 'chaos'), true);
});

test('expandLoadRequest refuses an over-long name before the suggestion scan and bounds the work', () => {
  // Regression: a 20 KB unknown name used to be compared against every
  // candidate with an O(|query| x |candidate|) edit distance; twenty of them
  // took seconds. Such a name cannot be a real identifier, so it is refused
  // with reason `invalid` and never reaches the scan.
  const loadable = new Set(Array.from({ length: 60 }, (_, i) => `tool_${String(i).padStart(2, '0')}`));
  const existing = new Set([...loadable, 'resident_a']);
  const longName = 'x'.repeat(MAX_NAME_LENGTH + 1);
  const started = Date.now();
  const result = expandLoadRequest({
    names: [longName, 'tool_01'],
    existing,
    loadable,
    disabled: new Set(),
    loaded: new Set(),
  });
  const elapsed = Date.now() - started;
  assert.equal(result.ok, false);
  assert.deepEqual(result.loaded, ['tool_01']);
  assert.deepEqual(result.rejected, [{ name: longName, reason: 'invalid', message: '工具名超过 128 个字符' }]);
  // The bounded scan stays well under the 100 ms budget even on a slow runner.
  assert.equal(elapsed < 100, true, `over-long name scan took ${elapsed} ms`);

  const longCluster = 'c'.repeat(MAX_NAME_LENGTH + 1);
  const clusterResult = expandLoadRequest({
    clusters: [longCluster],
    clusterList: [{ id: 'mcp:mega', tools: [...loadable] }],
    existing,
    loadable,
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.equal(clusterResult.ok, false);
  assert.equal(clusterResult.rejected[0].reason, 'invalid');

  // A name exactly at the limit is still evaluated normally.
  const edge = 'y'.repeat(MAX_NAME_LENGTH);
  const edgeResult = expandLoadRequest({
    names: [edge],
    existing,
    loadable,
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.equal(edgeResult.rejected[0].reason, 'unknown');
});

test('presetOnlySets never denies an exempt own-layer name and does not count it as kept', () => {
  // M4: the host resolves an Agent's own-layer registration from the Agent's
  // own scope, so a deny on it is a no-op. The panel already excluded such
  // rows from its blocked count; the host-side set must agree.
  const sets = presetOnlySets({
    globalNames: new Set(['bash', 'read', 'workflow', 'shadow_tool']),
    presetOwn: new Set(['bash']),
    keep: [],
    keepPrefixes: [],
    exempt: ['shadow_tool'],
  });
  assert.deepEqual([...sets.deny].sort(), ['read', 'workflow']);
  assert.deepEqual(sets.kept, ['bash']);
  assert.equal(sets.kept.includes('shadow_tool'), false);
});

test('resolveCatalogLanguage detects dominant source language and control plane stays unified English', () => {
  assert.equal(resolveCatalogLanguage('en', ['读取文件内容']), 'en');
  assert.equal(resolveCatalogLanguage('zh', ['Read file contents']), 'zh');
  assert.equal(resolveCatalogLanguage('source', ['Read file', 'Run shell', '搜索文件']), 'en');
  assert.equal(resolveCatalogLanguage('source', ['读取文件内容', '执行本地命令', 'Read file']), 'zh');
  assert.equal(resolveCatalogLanguage('source', []), 'en');

  const enNative = catalogText({
    clusters: [{ id: 'jobs', name: '后台任务 Jobs', catalogNameEn: 'Background Jobs', hintEn: 'inspect or kill jobs', tools: ['job_list', 'job_kill'] }],
    summaries: { job_list: 'List running jobs', job_kill: 'Stop a running job' },
    language: 'zh',
  });
  assert.match(enNative, /^## On-Demand Tool Catalog\n/);
  assert.match(enNative, /Background Jobs \[clusters: jobs\] \(inspect or kill jobs\): job_list — List running jobs; job_kill — Stop a running job/);
  assert.match(enNative, /batch-load all needed tools in one tg_load_tools call first, then call them once unlocked/);

  const enPtc = catalogText({
    clusters: [{ id: 'jobs', name: '后台任务 Jobs', catalogNameEn: 'Background Jobs', hintEn: 'inspect or kill jobs', tools: ['job_list'] }],
    summaries: { job_list: 'List running jobs' },
    ptc: true,
    language: 'zh',
  });
  assert.match(enPtc, /next run_code turn/);
  assert.doesNotMatch(enPtc, /up to 20/);

  assert.match(catalogRetirementText('en'), /do not call tg_load_tools/);
  assert.match(catalogRetirementText('zh'), /do not call tg_load_tools/);

  const emptyReq = expandLoadRequest({
    names: [],
    clusters: [],
    clusterList: [],
    existing: new Set(['workflow']),
    loadable: new Set(['workflow']),
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.match(emptyReq.rejected[0].message, /Provide at least one valid tool name/);
  const overBatch = expandLoadRequest({
    names: Array.from({ length: MAX_LOAD_BATCH + 1 }, (_, i) => `tool_${i}`),
    clusterList: [],
    existing: new Set(),
    loadable: new Set(),
    disabled: new Set(),
    loaded: new Set(),
  });
  assert.match(overBatch.rejected[0].message, /At most 20 tool names per batch/);
});

test('isConflictLoader matches global loaders and DSH 0.3.0 per-server MCP loaders', () => {
  assert.equal(isConflictLoader('tool_activate'), true);
  assert.equal(isConflictLoader('load_tools'), true);
  assert.equal(isConflictLoader('mcp__linear__load_tools'), true);
  assert.equal(isConflictLoader('mcp__my_srv__load_tools'), true);
  assert.equal(isConflictLoader('mcp__linear__list_issues'), false);
  assert.equal(isConflictLoader('mcp__load_tools'), false);
  assert.equal(isConflictLoader('mcp____load_tools'), false);
  assert.equal(isConflictLoader('mcp__a__b__load_tools'), false);
  assert.equal(isConflictLoader('tg_load_tools'), false);
  assert.equal(isConflictLoader(null), false);
  assert.equal(isConflictLoader(undefined), false);

  const sets = governanceSets({
    tools: {
      mcp__srv__load_tools: 'deferred',
      mcp__notion__load_tools: 'disabled',
      mcp__linear__load_tools: 'slim',
      workflow: 'deferred',
    },
    existing: new Set(['workflow', 'mcp__srv__load_tools', 'mcp__notion__load_tools', 'mcp__linear__load_tools']),
    upstreamHidden: new Set(),
    presetViewReliable: true,
    loaded: new Set(),
  });
  assert.deepEqual([...sets.deny], ['workflow']);
  assert.deepEqual(sets.deferred, ['workflow']);
  assert.deepEqual(sets.disabled, []);
  assert.deepEqual(sets.slim, []);
});

test('expandLoadRequest rejects previously unlocked tools marked unavailable instead of reporting alreadyLoaded', () => {
  const result = expandLoadRequest({
    names: ['wait_agent', 'workflow'],
    clusterList: [{ id: 'multi-agent', tools: ['wait_agent', 'workflow'] }],
    existing: new Set(['workflow']),
    loadable: new Set(['workflow']),
    disabled: new Set(),
    loaded: new Set(['wait_agent']),
    unavailable: new Set(['wait_agent']),
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.loaded, ['workflow']);
  assert.deepEqual(result.targets, ['workflow']);
  assert.deepEqual(result.alreadyLoaded, []);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].name, 'wait_agent');
  assert.equal(result.rejected[0].reason, 'failed');
  assert.match(result.rejected[0].message, /no longer exposed/i);
  assert.equal(result.available.includes('wait_agent'), false);
});
