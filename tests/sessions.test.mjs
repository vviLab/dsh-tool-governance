import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import {
  LOADED_STATE_DEFINITION,
  collectSessionTools,
  decodeZstdFrames,
  decodeZstdFramesDetailed,
  listSessionLogs,
  materializeLoadedFold,
  parseEventLines,
  replayLoads,
  scanHistory,
} from '../src/core/sessions.js';

/** Encode one event batch as an independent zstd frame. */
function frame(events) {
  return zstdCompressSync(Buffer.from(`${events.map(event => JSON.stringify(event)).join('\n')}\n`));
}

test('decodeZstdFrames reads every concatenated frame', () => {
  const buffer = Buffer.concat([
    frame([{ type: 'session', id: 's1' }]),
    frame([{ type: 'tool/call', data: { name: 'bash' } }]),
  ]);
  const text = decodeZstdFrames(buffer);
  assert.match(text, /"type":"session"/);
  assert.match(text, /"type":"tool\/call"/);
});

test('decodeZstdFrames ignores corrupt bytes and empty input', () => {
  assert.equal(decodeZstdFrames(Buffer.from('not zstd')), '');
  const torn = Buffer.concat([frame([{ type: 'session', id: 's1' }]), Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00])]);
  assert.match(decodeZstdFrames(torn), /"s1"/);
});

test('decodeZstdFrames rejects a magic-byte flood instead of probing it', () => {
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
  const flood = Buffer.alloc(magic.length * 100002);
  for (let i = 0; i < 100002; i += 1) flood.set(magic, i * magic.length);
  assert.equal(decodeZstdFrames(flood), '');
});

test('parseEventLines skips torn lines', () => {
  const events = parseEventLines('{"type":"a"}\nnot json\n{"type":"b"}');
  assert.deepEqual(events.map(event => event.type), ['a', 'b']);
});

test('collectSessionTools reads visible header tools and executed calls', () => {
  const events = parseEventLines(
    [
      JSON.stringify({ type: 'request/header', data: { header: { tools: [{ name: 'bash' }, { name: 'read' }] } } }),
      JSON.stringify({ type: 'tool/call', data: { name: 'bash' } }),
      JSON.stringify({ type: 'tool/ptc-dispatch', data: { name: 'workflow' } }),
    ].join('\n'),
  );
  const { visible, called } = collectSessionTools(events);
  assert.deepEqual([...visible].sort(), ['bash', 'read']);
  assert.deepEqual([...called].sort(), ['bash', 'workflow']);
});

test('replayLoads unions native calls and PTC dispatches, skipping failures', () => {
  const ptcBody = JSON.stringify({ ok: true, loaded: ['glob'], alreadyLoaded: [], rejected: [], available: [] });
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["read"]}' } },
    { type: 'tool/result', data: { message: { source: { callId: 'c1' }, isError: false } } },
    { type: 'tool/call', data: { callId: 'c2', name: 'tg_load_tools', arguments: '{"names":["workflow"]}' } },
    { type: 'tool/result', data: { message: { source: { callId: 'c2' }, isError: true } } },
    // A PTC dispatch stores the loader reply in `content`, exactly like a
    // `tool/result` message; there is no `result` field in the host event.
    { type: 'tool/ptc-dispatch', data: { name: 'tg_load_tools', isError: false, arguments: { names: ['glob'] }, content: [{ type: 'text', text: ptcBody }] } },
    { type: 'tool/ptc-dispatch', data: { name: 'tg_load_tools', isError: true, arguments: { names: ['grep'] } } },
    null,
    'ignored primitive',
  ];
  const { readable, loaded } = replayLoads(events, argumentsText => {
    const parsed = typeof argumentsText === 'string' ? JSON.parse(argumentsText) : argumentsText;
    return parsed.names ?? [];
  });
  assert.equal(readable, true);
  assert.deepEqual([...loaded].sort(), ['glob', 'read']);
});

test('replayLoads reports unreadable event logs', () => {
  assert.deepEqual(replayLoads(undefined, () => []), { readable: false, loaded: new Set() });
});

test('replayLoads drops a refused batch instead of expanding its arguments', () => {
  const body = JSON.stringify({ ok: false, loaded: [], alreadyLoaded: [], rejected: [{ name: 'nope', reason: 'unknown' }], available: [] });
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["read","nope"]}' } },
    { type: 'tool/result', data: { message: { source: { callId: 'c1' }, isError: false, content: [{ type: 'text', text: body }] } } },
  ];
  const { loaded } = replayLoads(events, () => ['read', 'nope']);
  assert.deepEqual([...loaded], []);
});

test('replayLoads restores the names the loader reported as loaded', () => {
  const body = JSON.stringify({ ok: true, loaded: ['job_list'], alreadyLoaded: ['read'], rejected: [], available: [] });
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"clusters":["jobs"]}' } },
    { type: 'tool/result', data: { message: { source: { callId: 'c1' }, isError: false, content: [{ type: 'text', text: body }] } } },
  ];
  const { loaded } = replayLoads(events, () => ['job_list', 'job_kill', 'job_output']);
  assert.deepEqual([...loaded].sort(), ['job_list', 'read']);
});

test('replayLoads reads the real PTC dispatch content payload and ignores a refused batch', () => {
  const events = [
    { type: 'tool/ptc-dispatch', data: { name: 'tg_load_tools', isError: false, arguments: { names: ['async_parse_pdf'] }, content: [{ type: 'text', text: JSON.stringify({ ok: false, loaded: [] }) }] } },
    { type: 'tool/ptc-dispatch', data: { name: 'tg_load_tools', isError: false, arguments: { names: ['read_pdf'] }, content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['read_pdf'] }) }] } },
  ];
  const { loaded } = replayLoads(events, () => ['async_parse_pdf', 'read_pdf']);
  assert.deepEqual([...loaded], ['read_pdf']);
});

test('replayLoads keeps the legacy result payload as a fallback', () => {
  const events = [
    { type: 'tool/ptc-dispatch', data: { name: 'tg_load_tools', isError: false, arguments: { names: ['async_parse_pdf'] }, result: { ok: false, loaded: [] } } },
  ];
  const { loaded } = replayLoads(events, () => ['async_parse_pdf']);
  assert.deepEqual([...loaded], []);
});

test('replayLoads tolerates malformed loaded fields instead of throwing', () => {
  const events = [
    { type: 'tool/ptc-dispatch', data: { name: 'tg_load_tools', isError: false, arguments: { names: ['read'] }, content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: 'read', alreadyLoaded: 7 }) }] } },
  ];
  // Malformed fields are ignored rather than co-opted: a string is not an
  // array, and a body that reported no valid names restores nothing.
  const { loaded } = replayLoads(events, () => ['read']);
  assert.deepEqual([...loaded], []);
});

test('replayLoads restores the valid subset of a partial-success call', () => {
  const body = JSON.stringify({
    ok: false,
    loaded: ['read_pdf'],
    alreadyLoaded: [],
    rejected: [{ name: 'parse_pdf', reason: 'unknown', suggestions: ['async_parse_pdf'] }],
    available: ['async_parse_pdf'],
  });
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["read_pdf","parse_pdf"]}' } },
    { type: 'tool/result', data: { message: { source: { callId: 'c1' }, isError: false, content: [{ type: 'text', text: body }] } } },
  ];
  const { loaded } = replayLoads(events, () => ['read_pdf', 'parse_pdf']);
  assert.deepEqual([...loaded], ['read_pdf']);
});

test('scanHistory keeps a __proto__ tool name as data', async t => {
  const root = mkdtempSync(join(tmpdir(), 'tg-sessions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '--ws--', 'session-proto');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'session.v4.jsonl.zstd'),
    frame([
      { type: 'request/header', data: { header: { tools: [{ name: '__proto__' }] } } },
      { type: 'tool/call', data: { name: '__proto__' } },
    ]),
  );
  const result = await scanHistory({ root, limit: 10 });
  assert.equal(Object.getPrototypeOf(result.tools), Object.prototype);
  assert.equal(Object.hasOwn(result.tools, '__proto__'), true);
  assert.deepEqual(result.tools.__proto__, { visibleSessions: 1, callSessions: 1 });
  assert.equal(Object.prototype.visibleSessions, undefined);
});

test('scanHistory aggregates frequency from a workspace of session logs', async t => {
  const root = mkdtempSync(join(tmpdir(), 'tg-sessions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '--ws--', 'session-a');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'session.v4.jsonl.zstd'),
    Buffer.concat([
      frame([
        { type: 'request/header', data: { header: { tools: [{ name: 'bash' }, { name: 'read' }] } } },
        { type: 'tool/call', data: { name: 'bash' } },
      ]),
      frame([{ type: 'request/header', data: { header: { tools: [{ name: 'bash' }] } } }]),
    ]),
  );
  const result = await scanHistory({ root, limit: 10 });
  assert.equal(result.available, true);
  assert.equal(result.sessions, 1);
  assert.deepEqual(result.tools.bash, { visibleSessions: 1, callSessions: 1 });
  assert.deepEqual(result.tools.read, { visibleSessions: 1, callSessions: 0 });
});

test('scanHistory counts a called-but-unoffered tool in the denominator', async t => {
  const root = mkdtempSync(join(tmpdir(), 'tg-sessions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '--ws--', 'session-called');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'session.v4.jsonl.zstd'),
    frame([
      { type: 'request/header', data: { header: { tools: [{ name: 'run_code' }] } } },
      { type: 'tool/ptc-dispatch', data: { name: 'workflow' } },
      { type: 'tool/call', data: { name: 'bash' } },
    ]),
  );
  const result = await scanHistory({ root, limit: 10 });
  assert.deepEqual(result.tools.workflow, { visibleSessions: 1, callSessions: 1 });
  assert.deepEqual(result.tools.bash, { visibleSessions: 1, callSessions: 1 });
  assert.deepEqual(result.tools.run_code, { visibleSessions: 1, callSessions: 0 });
});

test('scanHistory counts an undecodable log as a failure, not as an empty sample', async t => {
  // Regression: a log that decodeZstdFrames rejects (no zstd magic, magic
  // flood, or a bomb) came back as '' and was counted as a sampled session
  // that used no tools, diluting every rate in the frequency table.
  const root = mkdtempSync(join(tmpdir(), 'tg-sessions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '--ws--', 'session-b');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'session.v4.jsonl.zstd'), Buffer.from('this is not a zstd frame at all'));
  const result = await scanHistory({ root, limit: 10 });
  assert.equal(result.available, true);
  assert.equal(result.files, 1);
  assert.equal(result.sampled, 0);
  assert.equal(result.failures, 1);
  assert.deepEqual(result.tools, {});
});

test('parseEventLines walks lines without splitting and matches the split-based result', () => {
  const lines = [
    JSON.stringify({ type: 'a', data: { n: 1 } }),
    'not json',
    '',
    JSON.stringify({ type: 'b', data: { n: 2 } }),
  ];
  const text = `${lines.join('\n')}\n`;
  assert.deepEqual(parseEventLines(text), [{ type: 'a', data: { n: 1 } }, { type: 'b', data: { n: 2 } }]);
  assert.deepEqual(parseEventLines(''), []);
  assert.deepEqual(parseEventLines('\n\n'), []);
  // No trailing newline: the last line is still parsed.
  assert.deepEqual(parseEventLines('{"x":1}'), [{ x: 1 }]);
});

test('LOADED_STATE_DEFINITION folds native calls, PTC dispatches, partial success, failures and body-less fallbacks', () => {
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["ignored"]}' } },
    {
      type: 'tool/result',
      data: {
        message: {
          isError: false,
          source: { callId: 'c1' },
          content: [{ type: 'text', text: JSON.stringify({ ok: false, loaded: ['browser_click'], alreadyLoaded: ['browser_open'] }) }],
        },
      },
    },
    { type: 'tool/call', data: { callId: 'c2', name: 'tg_load_tools', arguments: '{"names":["workflow"]}' } },
    { type: 'tool/result', data: { message: { isError: true, source: { callId: 'c2' } } } },
    { type: 'tool/call', data: { callId: 'c3', name: 'tg_load_tools', arguments: '{"names":["read_pdf"]}' } },
    { type: 'tool/result', data: { message: { isError: false, source: { callId: 'c3' } } } },
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'tg_load_tools',
        isError: false,
        arguments: { names: ['ignored2'] },
        content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['visualize'] }) }],
      },
    },
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'tg_load_tools',
        isError: false,
        arguments: { names: ['ignored3'] },
        result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['schedule_add'] }) }] },
      },
    },
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'tg_load_tools',
        isError: true,
        arguments: { names: ['should_not_load'] },
      },
    },
  ];
  const expand = text => {
    const parsed = typeof text === 'string' ? JSON.parse(text) : text;
    return Array.isArray(parsed?.names) ? parsed.names : [];
  };
  let fold = LOADED_STATE_DEFINITION.init({}, 0);
  for (const event of events) fold = LOADED_STATE_DEFINITION.apply(fold, event);
  const materialized = materializeLoadedFold(fold, expand);
  const replayed = replayLoads(events, expand);
  assert.equal(materialized.readable, true);
  assert.deepEqual([...materialized.loaded].sort(), [...replayed.loaded].sort());
  assert.deepEqual(
    [...materialized.loaded].sort(),
    ['browser_click', 'browser_open', 'read_pdf', 'schedule_add', 'visualize'],
  );
});

test('LOADED_STATE_DEFINITION returns the same state reference for unrelated events and supports incremental folds', () => {
  const s0 = LOADED_STATE_DEFINITION.init({}, 0);
  const s1 = LOADED_STATE_DEFINITION.apply(s0, { type: 'user/message', data: { text: 'hello' } });
  const s2 = LOADED_STATE_DEFINITION.apply(s1, { type: 'tool/call', data: { callId: 'other', name: 'bash', arguments: '{}' } });
  const s3 = LOADED_STATE_DEFINITION.apply(s2, { type: 'tool/result', data: { message: { isError: false, source: { callId: 'other' } } } });
  assert.equal(s1, s0);
  assert.equal(s2, s0);
  assert.equal(s3, s0);

  // Incremental fold across two batches keeps prior loaded names intact.
  const firstBatch = [
    { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{}' } },
    {
      type: 'tool/result',
      data: {
        message: {
          isError: false,
          source: { callId: 'c1' },
          content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['visualize'] }) }],
        },
      },
    },
  ];
  const secondBatch = [
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'tg_load_tools',
        isError: false,
        content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['read_pdf'] }) }],
      },
    },
  ];
  let mid = s3;
  for (const event of firstBatch) mid = LOADED_STATE_DEFINITION.apply(mid, event);
  let end = mid;
  for (const event of secondBatch) end = LOADED_STATE_DEFINITION.apply(end, event);
  assert.deepEqual([...mid.loaded], ['visualize']);
  assert.deepEqual([...end.loaded].sort(), ['read_pdf', 'visualize']);
});

test('materializeLoadedFold returns an owned Set without mutating cached fold state and rejects malformed input', () => {
  let fold = LOADED_STATE_DEFINITION.init({}, 0);
  fold = LOADED_STATE_DEFINITION.apply(fold, { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["read_pdf"]}' } });
  fold = LOADED_STATE_DEFINITION.apply(fold, { type: 'tool/result', data: { message: { isError: false, source: { callId: 'c1' } } } });
  const out = materializeLoadedFold(fold, () => ['read_pdf']);
  assert.equal(out.readable, true);
  assert.notEqual(out.loaded, fold.loaded);
  assert.deepEqual([...out.loaded], ['read_pdf']);
  assert.deepEqual([...fold.loaded], []);
  out.loaded.add('mutated');
  assert.equal(fold.loaded.has('mutated'), false);

  assert.deepEqual(materializeLoadedFold(null, () => []), { readable: false, loaded: new Set() });
  assert.deepEqual(materializeLoadedFold({ loaded: [], unexpandedArgs: [] }, () => []), { readable: false, loaded: new Set() });
  assert.deepEqual(
    [...materializeLoadedFold({ loaded: new Set(['read_pdf', 42, null]), unexpandedArgs: [] }, () => []).loaded],
    ['read_pdf'],
  );
});

test('LOADED_STATE_DEFINITION handles body-less PTC dispatches, orphan results, unpaired calls and null events', () => {
  const s0 = LOADED_STATE_DEFINITION.init({}, 0);
  assert.equal(LOADED_STATE_DEFINITION.apply(s0, null), s0);
  assert.equal(LOADED_STATE_DEFINITION.apply(s0, { type: 'tool/result', data: { message: { isError: false, source: { callId: 'orphan' } } } }), s0);

  let fold = s0;
  fold = LOADED_STATE_DEFINITION.apply(fold, { type: 'tool/call', data: { callId: 'unpaired', name: 'tg_load_tools', arguments: '{"names":["never_finished"]}' } });
  fold = LOADED_STATE_DEFINITION.apply(fold, {
    type: 'tool/ptc-dispatch',
    data: { name: 'tg_load_tools', isError: false, arguments: '{"names":["visualize"]}' },
  });
  const out = materializeLoadedFold(fold, text => JSON.parse(text).names);
  assert.equal(out.readable, true);
  assert.deepEqual([...out.loaded], ['visualize']);
});

test('replayLoads and LOADED_STATE_DEFINITION treat PTC dispatch with omitted isError as success (only === true fails)', () => {
  const events = [
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'tg_load_tools',
        arguments: { names: ['read_pdf'] },
        content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['read_pdf'] }) }],
      },
    },
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'tg_load_tools',
        isError: 'truthy-non-bool',
        arguments: { names: ['visualize'] },
        content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['visualize'] }) }],
      },
    },
    {
      type: 'tool/ptc-dispatch',
      data: {
        name: 'tg_load_tools',
        isError: true,
        arguments: { names: ['blocked_err'] },
        content: [{ type: 'text', text: JSON.stringify({ ok: true, loaded: ['blocked_err'] }) }],
      },
    },
  ];
  const replayed = replayLoads(events, () => []);
  assert.deepEqual([...replayed.loaded].sort(), ['read_pdf', 'visualize']);
  let fold = LOADED_STATE_DEFINITION.init({}, 0);
  for (const event of events) fold = LOADED_STATE_DEFINITION.apply(fold, event);
  assert.deepEqual([...materializeLoadedFold(fold, () => []).loaded].sort(), ['read_pdf', 'visualize']);
});

test('decodeZstdFramesDetailed and scanHistory report truncated multi-frame logs as failures', async t => {
  const valid = frame([{ type: 'request/header', data: { header: { tools: [{ name: 'bash' }] } } }]);
  const second = frame([{ type: 'tool/call', data: { name: 'bash' } }]);
  const truncated = Buffer.concat([valid, second.subarray(0, Math.min(8, second.length - 1))]);
  const detailed = decodeZstdFramesDetailed(truncated);
  assert.equal(detailed.truncated, true);
  assert.match(detailed.text, /"bash"/);

  const root = mkdtempSync(join(tmpdir(), 'tg-sessions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '--ws--', 'session-trunc');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'session.v4.jsonl.zstd'), truncated);
  const res = await scanHistory({ root, limit: 10 });
  assert.equal(res.failures, 1);
  assert.equal(res.sampled, 0);
});

test('listSessionLogs ignores directory entries named session.v4.jsonl.zstd and normalizes limit', async t => {
  const root = mkdtempSync(join(tmpdir(), 'tg-sessions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const fakeDir = join(root, '--ws--', 'session-dir', 'session.v4.jsonl.zstd');
  await mkdir(fakeDir, { recursive: true });
  const realDir = join(root, '--ws--', 'session-real');
  await mkdir(realDir, { recursive: true });
  await writeFile(join(realDir, 'session.v4.jsonl.zstd'), frame([{ type: 'session', id: 's1' }]));

  assert.deepEqual(await listSessionLogs(root, 0), []);
  assert.deepEqual(await listSessionLogs(root, -5), []);
  const logs = await listSessionLogs(root, 10);
  assert.equal(logs.length, 1);
  assert.ok(logs[0].path.endsWith('session-real/session.v4.jsonl.zstd'));
});
