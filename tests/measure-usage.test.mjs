import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { extractSessionPreset, findOriginalDescriptions, measure, parseArgs, readSessionEvents, toolDefinitionChars } from '../scripts/measure-usage.mjs';
import { createLoaderTool } from '../src/core/loader-tool.js';
import { catalogText } from '../src/core/policy.js';
import { clustersWithFrequency, definitionChars } from '../src/core/scan.js';
import { hashSourceDescription } from '../src/core/slim.js';

test('measure isolates PTC SDK and catalog sections to the first system message', () => {
  const catalogBlock = [
    '以下工具的完整定义未在本次会话中常驻，需要时再加载。',
    '直接调用本目录中的工具会返回 unknown tool；必须先调用 tg_load_tools 解锁。',
    '加载方式：调用 tg_load_tools，传入 names（单个工具名）或 clusters（簇标识）。',
    '已经出现在当前工具列表中的工具不要重复加载；重复加载会幂等返回已装载项，不会改变工具集。',
    '',
    '- 后台任务 Jobs [clusters: jobs]：job_list（列出后台任务）',
  ].join('\n');
  const sdkBlock = 'declare const tools: {\n  bash(args: { command: string }): Promise<string>;\n};';
  const combinedSystem = [
    '## Persona',
    'You are an assistant.',
    '',
    catalogBlock,
    '',
    '```ts',
    sdkBlock,
    '```',
    '',
    '## Extra trailing section',
    'Lots of unrelated instructions that must not be counted in SDK or catalog.',
  ].join('\n');

  const events = [
    null,
    'ignored primitive',
    { type: 'request/header', data: { header: { tools: [{ name: 'run_code' }] } } },
    { type: 'system/message', data: { message: { content: combinedSystem } } },
    { type: 'assistant/message', data: { usage: { inputTokens: 1200, cacheReadTokens: 800, totalTokens: 1500 } } },
    // A second-turn system/message update must never inflate first-request metrics.
    { type: 'system/message', data: { message: { content: 'The following replaces earlier instructions:\n' + 'x'.repeat(5000) } } },
    { type: 'tool/ptc-dispatch', data: { name: 'bash' } },
  ];

  const result = measure(events, '/tmp/fake.v4.jsonl.zstd');
  assert.equal(result.carrier, 'ptc');
  assert.equal(result.catalogChars, catalogBlock.length);
  assert.equal(result.definitionChars, sdkBlock.length);
  assert.equal(result.firstInputTokens, 1200);
  assert.equal(result.firstCacheReadTokens, 800);
  assert.equal(result.firstTotalTokens, 1500);
  assert.deepEqual(result.toolCalls, { bash: 1 });
});

test('measure handles native flat header tools and skips nullish tool entries', () => {
  const events = [
    {
      type: 'request/header',
      data: { tools: [null, { name: 'bash', description: 'run shell', parameters: {} }] },
    },
    { type: 'tool/call', data: { name: 'bash' } },
  ];
  const result = measure(events, '/tmp/native.v4.jsonl.zstd');
  assert.equal(result.carrier, 'native');
  assert.equal(result.toolCount, 1);
  assert.ok(result.definitionChars > 0);
  assert.equal(result.catalogChars, 0);
});

test('parseArgs validates missing option values and supports = syntax', () => {
  assert.throws(() => parseArgs(['--latest', '--home']), /missing value for --home/);
  assert.throws(() => parseArgs(['--session', '--json']), /missing value for --session/);
  assert.throws(() => parseArgs(['--session=']), /missing value for --session/);
  // The `=` form enforces the same "value is not the next flag" rule as the spaced form.
  assert.throws(() => parseArgs(['--session=--json']), /missing value for --session/);
  assert.throws(() => parseArgs(['--home=--latest']), /missing value for --home/);
  const parsed = parseArgs(['--session=/tmp/a.zstd', '--home=/tmp/h', '--json']);
  assert.equal(parsed.session, '/tmp/a.zstd');
  assert.equal(parsed.home, '/tmp/h');
  assert.equal(parsed.json, true);
});

test('loader-tool handles missing agent, non-governance mode, render and presentCall', async () => {
  const loader = createLoaderTool({
    agentState: agent => (agent.id === 'known' ? { mode: 'passthrough', skipped: false, loaded: new Set() } : undefined),
    applyAgent: () => true,
    environment: () => ({ existing: new Set(), loadable: new Set(), disabled: new Set(), clusters: [] }),
    record: () => {},
  });

  assert.equal(loader.parameters.properties.names.minItems, undefined);
  assert.equal(loader.parameters.properties.clusters.minItems, undefined);
  assert.match(loader.description, /On-Demand Tool Catalog/);
  assert.match(loader.description, /Batch-load needed tools in one call/);
  assert.match(loader.description, /guidance/);
  assert.doesNotMatch(loader.description, /20/);
  assert.match(loader.parameters.properties.names.description, /max 20 per batch/);
  assert.match(loader.parameters.properties.clusters.description, /uncapped/);

  const loaderPtc = createLoaderTool({
    agentState: () => undefined,
    applyAgent: () => true,
    environment: () => ({ existing: new Set(), loadable: new Set(), disabled: new Set(), clusters: [] }),
    record: () => {},
    ptc: true,
  });
  assert.match(loaderPtc.description, /next run_code turn/);
  assert.match(loaderPtc.description, /batch-load needed tools in one call/);
  assert.doesNotMatch(loaderPtc.description, /20/);

  const noAgent = await loader.execute({ names: ['workflow'] }, {});
  assert.equal(noAgent.ok, false);

  const unknownAgent = await loader.execute({ names: ['workflow'] }, { agent: { id: 'missing' } });
  assert.equal(unknownAgent.ok, false);

  const passthrough = await loader.execute({ names: ['workflow'] }, { agent: { id: 'known' } });
  assert.equal(passthrough.ok, false);
  assert.deepEqual(passthrough.rejected, [{ name: 'tg_load_tools', reason: 'disabled' }]);

  const rendered = loader.output.render({}, passthrough);
  assert.equal(rendered[0].type, 'text');
  assert.equal(JSON.parse(rendered[0].text).ok, false);

  const card = loader.presentCall({ names: ['workflow'], clusters: ['jobs'] });
  assert.equal(card.card.title, 'Load on-demand tools');
  assert.equal(card.card.subtitle, 'workflow, jobs');
});

test('measure recognizes the new ## 按需加载工具目录 heading format', () => {
  const catalogBlock = catalogText({
    clusters: [{ id: 'jobs', name: '后台任务 Jobs', hint: '需要管理后台任务时加载', tools: ['job_list'] }],
    summaries: { job_list: '列出后台任务' },
    language: 'zh',
  });
  const events = [
    { type: 'request/header', data: { header: { tools: [{ name: 'run_code' }] } } },
    { type: 'system/message', data: { message: { content: `## Persona\nHi.\n\n${catalogBlock}\n\n## Next\nOther.` } } },
  ];
  const result = measure(events, '/tmp/new-heading.v4.jsonl.zstd');
  assert.equal(result.catalogChars, catalogBlock.length);

  const enCatalog = catalogText({
    clusters: [{ id: 'jobs', name: '后台任务 Jobs', catalogNameEn: 'Background Jobs', hintEn: 'inspect or kill jobs', tools: ['job_list'] }],
    summaries: { job_list: 'List background jobs' },
    language: 'en',
  });
  const enEvents = [
    { type: 'request/header', data: { header: { tools: [{ name: 'run_code' }] } } },
    { type: 'system/message', data: { message: { content: `## Persona\nHi.\n\n${enCatalog}\n\n## Next\nOther.` } } },
  ];
  assert.equal(measure(enEvents, '/tmp/en-heading.v4.jsonl.zstd').catalogChars, enCatalog.length);
});

test('loader-tool outputs conform to RESULT_SCHEMA across empty, partial-truncated, and rollback paths', async () => {
  const many = Array.from({ length: 35 }, (_, i) => `mcp__big__t_${String(i).padStart(2, '0')}`);
  const state = { mode: 'governance', skipped: false, loaded: new Set() };
  let failApply = false;
  const loader = createLoaderTool({
    agentState: () => state,
    applyAgent: () => !failApply,
    environment: () => ({
      existing: new Set(['solo', ...many]),
      loadable: new Set(['solo', ...many]),
      disabled: new Set(),
      clusters: [
        { id: 'auto:solo', tools: ['solo'] },
        { id: 'mcp:big', tools: many },
      ],
    }),
    record: () => {},
    collectGuidance: () => [{ section: 'tool:solo', text: 'use solo carefully' }],
  });
  const schema = loader.output.schema;
  const allowedTop = new Set(Object.keys(schema.properties));
  const allowedReasons = new Set(schema.properties.rejected.items.properties.reason.enum);
  const checkSchema = resp => {
    for (const key of Object.keys(resp)) assert.equal(allowedTop.has(key), true, `unexpected key ${key}`);
    for (const req of schema.required) assert.equal(Object.hasOwn(resp, req), true, `missing required ${req}`);
    for (const item of resp.rejected) assert.equal(allowedReasons.has(item.reason), true, `unexpected reason ${item.reason}`);
  };

  // Empty request
  const empty = await loader.execute({ names: [], clusters: [] }, { agent: { id: 'a' } });
  checkSchema(empty);
  assert.equal(empty.ok, false);
  assert.equal(empty.rejected[0].reason, 'empty_request');
  assert.equal(empty.available.length, 30);
  assert.equal(empty.availableTruncated, true);
  assert.deepEqual(empty.availableClusters, ['auto:solo', 'mcp:big']);

  // Partial success + truncation: `solo` loads and `auto:solo` drops from `availableClusters`
  const partial = await loader.execute({ names: ['solo', 'ghost'], clusters: [] }, { agent: { id: 'a' } });
  checkSchema(partial);
  assert.equal(partial.ok, false);
  assert.deepEqual(partial.loaded, ['solo']);
  assert.equal(partial.available.length, 30);
  assert.equal(partial.availableTruncated, true);
  assert.deepEqual(partial.availableClusters, ['mcp:big']);
  assert.deepEqual(partial.guidance, [{ section: 'tool:solo', text: 'use solo carefully' }]);

  // Rollback failure + truncation
  failApply = true;
  const rolledBack = await loader.execute({ names: [many[0]] }, { agent: { id: 'a' } });
  checkSchema(rolledBack);
  assert.equal(rolledBack.ok, false);
  assert.deepEqual(rolledBack.rejected, [{ name: many[0], reason: 'failed' }]);
  assert.equal(rolledBack.available.length, 30);
  assert.equal(rolledBack.availableTruncated, true);
  assert.deepEqual(rolledBack.availableClusters, ['mcp:big']);
});

test('toolDefinitionChars counts a hostile definition as zero instead of throwing', () => {
  const circular = { name: 'loop', description: '', parameters: {} };
  circular.parameters.self = circular.parameters;
  assert.equal(toolDefinitionChars({ name: 'ok', description: 'd', parameters: { type: 'object' } }), JSON.stringify({ name: 'ok', description: 'd', parameters: { type: 'object' } }).length);
  assert.equal(toolDefinitionChars(circular), 0);
  assert.equal(toolDefinitionChars({ name: 'big', parameters: { n: 1n } }), 0);
});

test('scan helpers tolerate circular parameters and zero visibleSessions', () => {
  const circular = {};
  circular.self = circular;
  assert.equal(definitionChars({ name: 'loop', description: 'x', parameters: circular }), 0);

  const clustered = clustersWithFrequency(['bash'], { bash: { visibleSessions: 0, callSessions: 0 } });
  assert.equal(clustered[0].tools[0].rate, null);
});

test('clustersWithFrequency never reports a usage rate above 100%', () => {
  const calledOnly = clustersWithFrequency(['workflow'], { workflow: { visibleSessions: 0, callSessions: 2 } });
  assert.equal(calledOnly[0].tools[0].visibleSessions, 2, 'a call proves the tool was available in that session');
  assert.equal(calledOnly[0].tools[0].rate, 1);
  const ordinary = clustersWithFrequency(['bash'], { bash: { visibleSessions: 4, callSessions: 1 } });
  assert.equal(ordinary[0].tools[0].rate, 0.25);
  const malformed = clustersWithFrequency(['bash'], {
    bash: { visibleSessions: Number.NaN, callSessions: Number.NaN },
  });
  assert.equal(malformed[0].tools[0].visibleSessions, 0);
  assert.equal(malformed[0].tools[0].callSessions, 0);
  assert.equal(malformed[0].tools[0].rate, null);
});

test('measure extracts governanceQuality across native tool/call+result and PTC dispatches', () => {
  const nativeEvents = [
    { type: 'request/header', data: { tools: [{ name: 'bash', description: 'shell', parameters: {} }] } },
    // 1. Native names-only partial success (loads job_list, rejects ghost)
    { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: JSON.stringify({ names: ['job_list', 'ghost'] }) } },
    {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c1' },
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ ok: false, loaded: ['job_list'], rejected: [{ name: 'ghost', reason: 'unknown' }] }) }],
        },
      },
    },
    // 2. Native cluster load (loads job_list again + job_output -> unique loadedTools should be 2)
    { type: 'tool/call', data: { callId: 'c2', name: 'tg_load_tools', arguments: { clusters: ['jobs'] } } },
    {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c2' },
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['job_list', 'job_output'], rejected: [] }) }],
        },
      },
    },
    // 3. Non-loader unknown tool error
    { type: 'tool/call', data: { callId: 'c3', name: 'browser_open', arguments: '{}' } },
    {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c3' },
          isError: true,
          content: [{ type: 'text', text: 'UNKNOWN_TOOL: tool "browser_open" is not registered' }],
        },
      },
    },
    // 4. Non-error result mentioning UNKNOWN_TOOL must not be counted
    { type: 'tool/call', data: { callId: 'c4', name: 'bash', arguments: '{}' } },
    {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c4' },
          isError: false,
          content: [{ type: 'text', text: 'echo UNKNOWN_TOOL' }],
        },
      },
    },
  ];
  const nativeRes = measure(nativeEvents, '/tmp/native-qual.v4.jsonl.zstd');
  assert.deepEqual(nativeRes.governanceQuality, {
    loadCalls: 2,
    clusterLoadCalls: 1,
    loadedTools: 2,
    rejectedCount: 1,
    unknownToolErrors: 1,
  });

  const ptcEvents = [
    { type: 'request/header', data: { header: { tools: [{ name: 'run_code' }] } } },
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'tg_load_tools',
        arguments: { clusters: ['browser'] },
        isError: false,
        content: [{ type: 'text', text: JSON.stringify({ ok: false, loaded: ['browser_open', 'browser_click'], rejected: [{ name: 'bad_x', reason: 'disabled' }, { name: 'bad_y', reason: 'unknown' }] }) }],
      },
    },
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'missing_tool',
        isError: true,
        content: [{ type: 'text', text: 'Error: unknown tool missing_tool' }],
      },
    },
  ];
  const ptcRes = measure(ptcEvents, '/tmp/ptc-qual.v4.jsonl.zstd');
  assert.deepEqual(ptcRes.governanceQuality, {
    loadCalls: 1,
    clusterLoadCalls: 1,
    loadedTools: 2,
    rejectedCount: 2,
    unknownToolErrors: 1,
  });

  // Zero-call session keeps legacy keys intact and returns all-zero governanceQuality.
  const emptyRes = measure([], '/tmp/empty.v4.jsonl.zstd');
  assert.deepEqual(Object.keys(emptyRes).sort(), [
    'carrier',
    'catalogChars',
    'definitionChars',
    'firstCacheReadTokens',
    'firstInputTokens',
    'firstTotalTokens',
    'governanceQuality',
    'session',
    'slimResident',
    'toolCalls',
    'toolCount',
  ]);
  assert.deepEqual(emptyRes.governanceQuality, {
    loadCalls: 0,
    clusterLoadCalls: 0,
    loadedTools: 0,
    rejectedCount: 0,
    unknownToolErrors: 0,
  });
});

test('measure governanceQuality avoids Chinese 未注册 false positives and covers error/fallback edge cases', () => {
  const events = [
    // Business error containing generic 未注册 must NOT be counted as unknownToolErrors.
    { type: 'tool/call', data: { callId: 'b1', name: 'mcp_auth', arguments: '{}' } },
    {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'b1' },
          isError: true,
          content: [{ type: 'text', text: '登录失败：用户未注册' }],
        },
      },
    },
    // Tool-specific Chinese 未注册 phrasing IS counted.
    { type: 'tool/call', data: { callId: 'b2', name: 'ghost_tool', arguments: '{}' } },
    {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'b2' },
          isError: true,
          content: [{ type: 'text', text: '调用失败：工具 ghost_tool 未注册' }],
        },
      },
    },
    // Outer data.error.code = UNKNOWN_TOOL is still detected even when msg content has plain text.
    { type: 'tool/call', data: { callId: 'b3', name: 'ghost_2', arguments: '{}' } },
    {
      type: 'tool/result',
      data: {
        error: { code: 'UNKNOWN_TOOL' },
        message: {
          source: { callId: 'b3' },
          isError: true,
          content: [{ type: 'text', text: 'call rejected' }],
        },
      },
    },
    // Loader call with invalid JSON arguments and isError:true result: counts loadCalls only.
    { type: 'tool/call', data: { callId: 'l1', name: 'tg_load_tools', arguments: '{not-json' } },
    {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'l1' },
          isError: true,
          content: [{ type: 'text', text: 'UNKNOWN_TOOL' }],
        },
      },
    },
    // PTC legacy data.result fallback with empty clusters:[] must not count as clusterLoadCalls.
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'tg_load_tools',
        arguments: { names: ['job_list'], clusters: [] },
        isError: false,
        result: { ok: true, loaded: ['job_list'], rejected: [] },
      },
    },
  ];
  const res = measure(events, '/tmp/edge-qual.v4.jsonl.zstd');
  assert.deepEqual(res.governanceQuality, {
    loadCalls: 2,
    clusterLoadCalls: 0,
    loadedTools: 1,
    rejectedCount: 0,
    unknownToolErrors: 2,
  });
});

test('measure reports slimResident active, stale and savedDescChars while keeping existing fields compatible', () => {
  const events = [
    {
      type: 'request/header',
      data: {
        tools: [
          { name: 'read_file', description: '按路径分段读取文件。', parameters: { type: 'object', properties: {} } },
          { name: 'grep_search', description: 'Original verbose description after upstream update', parameters: { type: 'object', properties: {} } },
        ],
      },
    },
  ];
  const res = measure(events, 'slim-session', {
    policy: {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { read_file: 'slim', grep_search: 'slim', missing_tool: 'slim' } },
      },
    },
    slim: {
      maxLength: 400,
      entries: {
        read_file: { description: '按路径分段读取文件。', sourceHash: 'a'.repeat(64) },
        grep_search: { description: '旧版精简检索。', sourceHash: 'b'.repeat(64) },
      },
    },
    originalDescriptions: {
      read_file: 'A'.repeat(200),
    },
  });
  assert.equal(res.carrier, 'native');
  assert.equal(res.toolCount, 2);
  assert.deepEqual(res.slimResident, {
    configuredCount: 3,
    activeCount: 1,
    staleCount: 2,
    savedDescChars: 200 - Array.from('按路径分段读取文件。').length,
  });

  // Without slim/policy options, slimResident defaults to zeros cleanly.
  const empty = measure(events, 'no-slim');
  assert.deepEqual(empty.slimResident, { configuredCount: 0, activeCount: 0, staleCount: 0, savedDescChars: 0 });
});

test('measure scopes slimResident.configuredCount to session agentPreset and honors explicit preset override', () => {
  const policy = {
    schemaVersion: 1,
    presets: {
      standard: { mode: 'governance', tools: { bash: 'slim', read: 'slim' } },
      other: { mode: 'governance', tools: { write: 'slim', edit: 'slim', grep: 'slim' } },
      liangshen: { mode: 'passthrough' },
    },
  };
  const slim = {
    maxLength: 400,
    entries: {
      bash: { description: '执行命令。', sourceHash: hashSourceDescription('Original bash description') },
      read: { description: '读取文件。', sourceHash: hashSourceDescription('Original read description') },
      write: { description: '写入文件。', sourceHash: hashSourceDescription('Original write description') },
    },
  };
  const events = [
    { type: 'session', version: 4, id: 's1', agentPreset: 'standard' },
    {
      type: 'request/header',
      data: {
        tools: [
          { name: 'bash', description: '执行命令。', parameters: {} },
          { name: 'read', description: '读取文件。', parameters: {} },
        ],
      },
    },
  ];
  assert.equal(extractSessionPreset(events), 'standard');
  const res = measure(events, 'std-session', { policy, slim });
  assert.equal(res.slimResident.configuredCount, 2);
  assert.equal(res.slimResident.activeCount, 2);

  // Passthrough session preset reports 0 configuredCount instead of unioning other presets.
  const passthroughRes = measure(
    [{ type: 'session', version: 4, id: 's2', agentPreset: 'liangshen' }, events[1]],
    'pt-session',
    { policy, slim },
  );
  assert.equal(passthroughRes.slimResident.configuredCount, 0);
  assert.equal(passthroughRes.slimResident.activeCount, 0);

  // Explicit options.preset overrides session header.
  const overrideRes = measure(events, 'override-session', { policy, slim, preset: 'other' });
  assert.equal(overrideRes.slimResident.configuredCount, 3);
});

test('findOriginalDescriptions resolves exact sourceHash matches from history and supports baseline fallback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-tg-measure-'));
  try {
    const origBash = 'Run a shell command in a fresh subshell with detailed guidance and safety notes.';
    const origRead = 'Read a UTF-8 file by line range with explicit offset controls.';
    const policy = {
      schemaVersion: 1,
      presets: {
        standard: { mode: 'governance', tools: { bash: 'slim', read: 'slim' } },
        other: { mode: 'governance', tools: { write: 'slim' } },
      },
    };
    const slim = {
      maxLength: 400,
      entries: {
        bash: { description: '执行命令。', sourceHash: hashSourceDescription(origBash) },
        read: { description: '读取文件。', sourceHash: hashSourceDescription(origRead) },
        write: { description: '写入文件。', sourceHash: hashSourceDescription('Original write desc') },
      },
    };

    // Historical session log containing un-slimmed bash (matching hash) and an outdated read (wrong hash).
    const histDir = join(root, 'sessions', 'ws1', 'session-hist');
    await mkdir(histDir, { recursive: true });
    const histPath = join(histDir, 'session.v4.jsonl.zstd');
    const histLines = [
      JSON.stringify({ type: 'session', version: 4, id: 'hist', agentPreset: 'standard' }),
      JSON.stringify({
        type: 'request/header',
        data: {
          header: {
            tools: [
              { name: 'bash', description: origBash, parameters: {} },
              { name: 'read', description: 'Outdated read wording that fails hash check', parameters: {} },
            ],
          },
        },
      }),
    ].join('\n');
    await writeFile(histPath, zstdCompressSync(Buffer.from(histLines, 'utf8')));

    // Target session contains origRead only; excluding it verifies excludePath actually skips it.
    const curDir = join(root, 'sessions', 'ws1', 'session-cur');
    await mkdir(curDir, { recursive: true });
    const curPath = join(curDir, 'session.v4.jsonl.zstd');
    const curLines = [
      JSON.stringify({ type: 'session', version: 4, id: 'cur', agentPreset: 'standard' }),
      JSON.stringify({
        type: 'request/header',
        data: { header: { tools: [{ name: 'read', description: origRead, parameters: {} }] } },
      }),
    ].join('\n');
    await writeFile(curPath, zstdCompressSync(Buffer.from(curLines, 'utf8')));

    // Corrupt historical log is skipped cleanly.
    const badDir = join(root, 'sessions', 'ws1', 'session-corrupt');
    await mkdir(badDir, { recursive: true });
    await writeFile(join(badDir, 'session.v4.jsonl.zstd'), Buffer.from('not-zstd-bytes'));

    const fromHistory = await findOriginalDescriptions({
      home: root,
      policy,
      slim,
      preset: ' standard ',
      excludePath: curPath,
    });
    assert.equal(fromHistory.bash, origBash);
    assert.equal(fromHistory.read, undefined);
    assert.equal(fromHistory.write, undefined);

    // Explicit baseline fills read when non-slim, and skips entries equal to slim text.
    const fromBaseline = await findOriginalDescriptions({
      home: root,
      policy,
      slim,
      preset: 'standard',
      excludePath: curPath,
      baselineEvents: [
        {
          type: 'request/header',
          data: {
            tools: [
              { name: 'read', description: 'Baseline read description' },
              { name: 'bash', description: '执行命令。' },
            ],
          },
        },
      ],
    });
    assert.equal(fromBaseline.bash, origBash);
    assert.equal(fromBaseline.read, 'Baseline read description');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('parseArgs supports --preset and --baseline flags and rejects missing values', () => {
  const parsed = parseArgs(['--latest', '--preset', 'standard', '--baseline=/tmp/base.zstd']);
  assert.equal(parsed.preset, 'standard');
  assert.equal(parsed.baseline, '/tmp/base.zstd');
  assert.throws(() => parseArgs(['--preset', '--json']), /missing value for --preset/);
  assert.throws(() => parseArgs(['--baseline=']), /missing value for --baseline/);
  assert.throws(() => parseArgs(['--session', '/tmp/a.zstd', '--latest']), /cannot combine --session and --latest/);
  assert.throws(() => parseArgs(['--', 'extra']), /unknown argument extra/);
});

test('measure verifies slimResident for PTC SDKs, avoids fabricating counts on unknown carrier, and readSessionEvents rejects corrupt/truncated logs', async t => {
  const policy = {
    schemaVersion: 1,
    presets: {
      standard: { mode: 'governance', tools: { bash: 'slim', read_file: 'slim' } },
    },
  };
  const slim = {
    maxLength: 400,
    entries: {
      bash: { description: 'Run shell command.', sourceHash: hashSourceDescription('Original verbose bash description') },
      read_file: { description: 'Read file lines.', sourceHash: hashSourceDescription('Original verbose read_file description') },
    },
  };
  const originalDescriptions = {
    bash: 'A'.repeat(180),
    read_file: 'B'.repeat(180),
  };

  // Unknown carrier: must NOT fabricate activeCount or savedDescChars.
  const unknownRes = measure([], '/tmp/unknown.zstd', { policy, slim, preset: 'standard', originalDescriptions });
  assert.equal(unknownRes.carrier, 'unknown');
  assert.equal(unknownRes.slimResident.configuredCount, 2);
  assert.equal(unknownRes.slimResident.activeCount, 0);
  assert.equal(unknownRes.slimResident.savedDescChars, 0);

  // PTC carrier: bash has slim description in SDK, read_file still has verbose original -> 1 active, 1 stale.
  const ptcEvents = [
    { type: 'request/header', data: { header: { tools: [{ name: 'run_code' }] } } },
    {
      type: 'system/message',
      data: {
        message: {
          content: [
            '```ts',
            'declare const tools: {',
            '  /** Run shell command. */',
            '  bash(args: { command: string }): Promise<string>;',
            '  /** Original verbose read_file description */',
            '  read_file(args: { path: string }): Promise<string>;',
            '};',
            '```',
          ].join('\n'),
        },
      },
    },
  ];
  const ptcRes = measure(ptcEvents, '/tmp/ptc.zstd', { policy, slim, preset: 'standard', originalDescriptions });
  assert.equal(ptcRes.carrier, 'ptc');
  assert.equal(ptcRes.slimResident.configuredCount, 2);
  assert.equal(ptcRes.slimResident.activeCount, 1);
  assert.equal(ptcRes.slimResident.staleCount, 1);
  assert.equal(ptcRes.slimResident.savedDescChars, 180 - 'Run shell command.'.length);

  // Native carrier where a configured slim tool is missing from request/header counts as stale.
  const nativeMissing = measure(
    [{ type: 'request/header', data: { tools: [{ name: 'bash', description: 'Run shell command.', parameters: {} }] } }],
    '/tmp/native.zstd',
    { policy, slim, preset: 'standard', originalDescriptions },
  );
  assert.equal(nativeMissing.slimResident.activeCount, 1);
  assert.equal(nativeMissing.slimResident.staleCount, 1);

  // readSessionEvents rejects corrupt, truncated, and non-file paths.
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tg-read-sess-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const corruptFile = join(dir, 'corrupt.zstd');
  await writeFile(corruptFile, Buffer.from('not-zstd'));
  await assert.rejects(() => readSessionEvents(corruptFile), /failed to decode/);

  const validFrame = zstdCompressSync(Buffer.from(`${JSON.stringify({ type: 'session', id: 's1' })}\n`));
  const truncatedFile = join(dir, 'trunc.zstd');
  await writeFile(truncatedFile, Buffer.concat([validFrame, validFrame.subarray(0, Math.min(8, validFrame.length - 1))]));
  await assert.rejects(() => readSessionEvents(truncatedFile), /failed to decode/);

  await assert.rejects(() => readSessionEvents(dir), /not a regular file/);
});
