import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import {
  collectSessionTools,
  decodeZstdFrames,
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
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'tg_load_tools', arguments: '{"names":["read"]}' } },
    { type: 'tool/result', data: { message: { source: { callId: 'c1' }, isError: false } } },
    { type: 'tool/call', data: { callId: 'c2', name: 'tg_load_tools', arguments: '{"names":["workflow"]}' } },
    { type: 'tool/result', data: { message: { source: { callId: 'c2' }, isError: true } } },
    { type: 'tool/ptc-dispatch', data: { name: 'tg_load_tools', isError: false, arguments: { names: ['glob'] } } },
    { type: 'tool/ptc-dispatch', data: { name: 'tg_load_tools', isError: true, arguments: { names: ['grep'] } } },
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

test('replayLoads reads a PTC dispatch result payload', () => {
  const events = [
    { type: 'tool/ptc-dispatch', data: { name: 'tg_load_tools', isError: false, arguments: { names: ['async_parse_pdf'] }, result: { ok: false, loaded: [] } } },
  ];
  const { loaded } = replayLoads(events, () => ['async_parse_pdf']);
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

test('scanHistory aggregates frequency from a workspace of session logs', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tg-sessions-'));
  const dir = join(root, '--ws--', 'session-a');
  const { mkdir } = await import('node:fs/promises');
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
