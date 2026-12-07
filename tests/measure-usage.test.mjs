import assert from 'node:assert/strict';
import test from 'node:test';
import { measure, parseArgs, toolDefinitionChars } from '../scripts/measure-usage.mjs';
import { createLoaderTool } from '../src/core/loader-tool.js';
import { clustersWithFrequency, definitionChars } from '../src/core/scan.js';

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
  assert.match(loader.description, /按需加载工具目录/);
  assert.match(loader.description, /guidance/);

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
  assert.equal(card.card.subtitle, 'workflow, jobs');
});

test('measure recognizes the new ## 按需加载工具目录 heading format', () => {
  const catalogBlock = [
    '## 按需加载工具目录',
    '以下工具的完整定义未在本次会话中常驻，未解锁前不可调用；需要时再加载。',
    '加载方式：调用 tg_load_tools，明确只需单个工具传 names（单批最多 20 项），涉及配套多步操作或整套扩展能力传 clusters（整簇展开不受 20 项限制）。加载成功后可直接调用。',
    '已在当前工具列表中的工具无需重复加载。',
    '',
    '- 后台任务 Jobs [clusters: jobs]：job_list — 列出后台任务',
  ].join('\n');
  const events = [
    { type: 'request/header', data: { header: { tools: [{ name: 'run_code' }] } } },
    { type: 'system/message', data: { message: { content: `## Persona\nHi.\n\n${catalogBlock}\n\n## Next\nOther.` } } },
  ];
  const result = measure(events, '/tmp/new-heading.v4.jsonl.zstd');
  assert.equal(result.catalogChars, catalogBlock.length);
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
