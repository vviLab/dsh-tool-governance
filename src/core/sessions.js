/**
 * Session-log reading: multi-frame zstd decoding, history frequency, and
 * `tg_load_tools` replay for resume/fork.
 * @module tool-governance/core/sessions
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { zstdDecompressSync } from 'node:zlib';
import { LOADER_TOOL } from './config.js';

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/**
 * Split a concatenated zstd stream into frames and decode each.
 * @param {Buffer} buffer - whole file.
 * @returns {string} concatenated plain text.
 */
export function decodeZstdFrames(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  const offsets = [];
  let index = buffer.indexOf(ZSTD_MAGIC, 0);
  while (index !== -1) {
    offsets.push(index);
    index = buffer.indexOf(ZSTD_MAGIC, index + 4);
  }
  if (offsets.length === 0) return '';
  const parts = [];
  for (let i = 0; i < offsets.length; i += 1) {
    const start = offsets[i];
    // Extend past any false-positive magic sequence embedded inside a valid
    // frame's compressed payload before giving up on this frame start.
    for (let j = i + 1; j <= offsets.length; j += 1) {
      const end = j < offsets.length ? offsets[j] : buffer.length;
      if (end <= start) continue;
      try {
        parts.push(zstdDecompressSync(buffer.subarray(start, end)).toString('utf8'));
        i = j - 1;
        break;
      } catch {
        // Either this end cut inside a real frame, or `start` was not a frame.
      }
    }
  }
  return parts.join('');
}

/**
 * Parse JSON lines, ignoring unreadable lines.
 * @param {string} text - plain session log.
 * @returns {object[]} events.
 */
export function parseEventLines(text) {
  const events = [];
  for (const line of text.split('\n')) {
    if (line.length === 0) continue;
    try {
      const value = JSON.parse(line);
      if (value !== null && typeof value === 'object') events.push(value);
    } catch {
      // A torn final frame or a non-JSON line is skipped.
    }
  }
  return events;
}

/** Event payload, accepting both `{ data }` envelopes and flat records. */
function payloadOf(event) {
  return event?.data !== undefined && event.data !== null && typeof event.data === 'object' ? event.data : event;
}

/**
 * Count one session's visible and called tools.
 * @param {readonly object[]} events - parsed events.
 * @returns {{ visible: Set<string>, called: Set<string> }}
 */
export function collectSessionTools(events) {
  const visible = new Set();
  const called = new Set();
  for (const event of events) {
    const data = payloadOf(event);
    if (event.type === 'request/header') {
      const tools = data?.header?.tools ?? data?.tools;
      if (Array.isArray(tools)) {
        for (const tool of tools) if (typeof tool?.name === 'string') visible.add(tool.name);
      }
    } else if (event.type === 'tool/call' || event.type === 'tool/ptc-dispatch') {
      if (typeof data?.name === 'string') called.add(data.name);
    }
  }
  return { visible, called };
}

/** Parsed `tg_load_tools` result body, or undefined when the text is not one. */
function resultBody(message) {
  if (message !== null && typeof message === 'object' && typeof message.ok === 'boolean') return message;
  const blocks = Array.isArray(message?.content) ? message.content : [];
  for (const block of blocks) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    let parsed;
    try {
      parsed = JSON.parse(block.text);
    } catch {
      continue;
    }
    if (parsed !== null && typeof parsed === 'object' && typeof parsed.ok === 'boolean') return parsed;
  }
  return undefined;
}

/**
 * Replay `tg_load_tools` calls from a live session's events.
 *
 * A refused batch is not an error: the loader answers `{ ok: false }` with
 * `isError === false`, so the recorded result body decides. Without a body the
 * call is expanded from its arguments, exactly as the loader read them.
 * @param {readonly object[] | undefined} events - frozen events, or undefined when unreadable.
 * @param {(argumentsText: unknown, clusterIds: string[]) => string[]} expand - expands one call to tool names.
 * @returns {{ readable: boolean, loaded: Set<string> }} replay result.
 */
export function replayLoads(events, expand) {
  if (!Array.isArray(events)) return { readable: false, loaded: new Set() };
  const results = new Map();
  for (const event of events) {
    const data = payloadOf(event);
    if (event.type === 'tool/result' && typeof data?.message?.source?.callId === 'string') {
      results.set(data.message.source.callId, {
        failed: data.message.isError === true,
        body: resultBody(data.message),
      });
    }
  }
  const loaded = new Set();
  /** Record one call: its body when present, otherwise its expanded arguments. */
  const record = (body, argumentsText) => {
    if (body !== undefined) {
      // Partial-success calls report ok:false alongside the valid subset in
      // loaded/alreadyLoaded; fully refused batches leave both arrays empty.
      for (const name of [...(body.loaded ?? []), ...(body.alreadyLoaded ?? [])]) {
        if (typeof name === 'string') loaded.add(name);
      }
      return;
    }
    for (const name of expand(argumentsText, [])) loaded.add(name);
  };
  for (const event of events) {
    const data = payloadOf(event);
    if (event.type === 'tool/call') {
      if (data?.name !== LOADER_TOOL || typeof data.callId !== 'string') continue;
      const outcome = results.get(data.callId);
      if (outcome === undefined || outcome.failed) continue;
      record(outcome.body, data.arguments);
    } else if (event.type === 'tool/ptc-dispatch') {
      if (data?.name !== LOADER_TOOL || data.isError !== false) continue;
      record(resultBody(data.result), data.arguments);
    }
  }
  return { readable: true, loaded };
}

/**
 * List session log files, newest first.
 * @param {string} root - sessions directory.
 * @param {number} limit - maximum files.
 * @returns {Promise<Array<{ path: string, mtimeMs: number }>>}
 */
export async function listSessionLogs(root, limit) {
  const files = [];
  let workspaces;
  try {
    workspaces = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue;
    const workspacePath = `${root}/${workspace.name}`;
    let sessions;
    try {
      sessions = await readdir(workspacePath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const session of sessions) {
      if (!session.isDirectory()) continue;
      const path = `${workspacePath}/${session.name}/session.v4.jsonl.zstd`;
      try {
        const info = await stat(path);
        files.push({ path, mtimeMs: info.mtimeMs });
      } catch {
        // Sessions without a v4 log are simply not sampled.
      }
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files.slice(0, Math.max(0, limit));
}

/**
 * Aggregate tool frequency across recent session logs.
 * @param {object} input - scan input.
 * @param {string} input.root - sessions directory.
 * @param {number} input.limit - maximum sessions to sample.
 * @param {(done: number, total: number) => void} [input.onProgress] - progress callback.
 * @returns {Promise<{ available: boolean, sessions: number, sampled: number, files: number, failures: number, tools: Record<string, { visibleSessions: number, callSessions: number }> }>}
 */
export async function scanHistory({ root, limit, onProgress }) {
  const logs = await listSessionLogs(root, limit);
  const tools = {};
  let sampled = 0;
  let failures = 0;
  for (let index = 0; index < logs.length; index += 1) {
    try {
      const buffer = await readFile(logs[index].path);
      const { visible, called } = collectSessionTools(parseEventLines(decodeZstdFrames(buffer)));
      for (const name of visible) {
        tools[name] ??= { visibleSessions: 0, callSessions: 0 };
        tools[name].visibleSessions += 1;
      }
      for (const name of called) {
        tools[name] ??= { visibleSessions: 0, callSessions: 0 };
        tools[name].callSessions += 1;
      }
      sampled += 1;
    } catch {
      failures += 1;
    }
    onProgress?.(index + 1, logs.length);
    if (index % 16 === 15) await new Promise(resolve => setImmediate(resolve));
  }
  return {
    available: logs.length > 0,
    sessions: sampled,
    sampled,
    files: logs.length,
    failures,
    tools,
  };
}
