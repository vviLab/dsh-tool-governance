/**
 * Session-log reading: multi-frame zstd decoding, history frequency, and
 * `tg_load_tools` replay for resume/fork.
 * @module tool-governance/core/sessions
 */
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { LOADER_TOOL } from './config.js';

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/** Largest session log this module reads; a bigger file is skipped, not decoded. */
export const MAX_SESSION_LOG_BYTES = 64 * 1024 * 1024;
/** Largest single zstd frame output accepted, bounding a decompression bomb. */
const MAX_FRAME_OUTPUT_BYTES = 32 * 1024 * 1024;
/** Largest decoded text kept from one log, bounding many-frame expansion. */
const MAX_TOTAL_OUTPUT_BYTES = 256 * 1024 * 1024;
/**
 * Candidate frame ends probed past one magic offset. A real frame boundary is
 * normally the very next magic offset, so this only absorbs false-positive
 * magic sequences embedded in a payload.
 */
const MAX_FRAME_PROBES = 8;
/**
 * Absolute cap on magic offsets and on decompression attempts. Legitimate
 * frames get one probe each plus a shared false-positive allowance; a file
 * packed with `ZSTD_MAGIC` bytes is rejected instead of probed.
 */
const MAX_MAGIC_OFFSETS = 100000;
const MAX_TOTAL_PROBES = 200000;
const FALSE_POSITIVE_BUDGET = 8192;

/**
 * Split a concatenated zstd stream into frames and decode each.
 *
 * Both the per-frame probe count and the total attempt count are bounded: an
 * adversarial log full of `ZSTD_MAGIC` bytes must not turn into an O(K²)
 * synchronous decompression loop. Oversized input and high-ratio frames are
 * rejected rather than expanded without limit.
 * @param {Buffer} buffer - whole file.
 * @returns {string} concatenated plain text.
 */
/**
 * Walk one Zstandard frame's header and block headers (RFC 8878 §3.1.1) from
 * `start` within `buffer`. Returns the exact byte offset immediately after the
 * complete frame (including optional 4-byte content checksum), or -1 if the
 * frame is malformed or truncated before `limit`.
 *
 * Node's `zlib.zstdDecompressSync` silently returns partial/empty output for
 * truncated zstd streams without throwing, so checking frame completeness here
 * guarantees truncated session logs are detected rather than miscounted.
 * @param {Buffer} buffer
 * @param {number} start
 * @param {number} limit
 * @returns {number}
 */
function zstdFrameEnd(buffer, start, limit) {
  if (start + 5 > limit) return -1;
  const fhd = buffer[start + 4];
  if ((fhd & 0x08) !== 0) return -1;
  const fcsFlag = (fhd >>> 6) & 3;
  const singleSegment = (fhd >>> 5) & 1;
  const hasChecksum = (fhd >>> 2) & 1;
  const didFlag = fhd & 3;
  const didBytes = didFlag === 0 ? 0 : didFlag === 1 ? 1 : didFlag === 2 ? 2 : 4;
  const windowBytes = singleSegment ? 0 : 1;
  const fcsBytes = fcsFlag === 0 ? (singleSegment ? 1 : 0) : fcsFlag === 1 ? 2 : fcsFlag === 2 ? 4 : 8;
  let pos = start + 5 + windowBytes + didBytes + fcsBytes;
  if (pos > limit) return -1;
  while (true) {
    if (pos + 3 > limit) return -1;
    const blockHeader = buffer[pos] | (buffer[pos + 1] << 8) | (buffer[pos + 2] << 16);
    pos += 3;
    const lastBlock = blockHeader & 1;
    const blockType = (blockHeader >>> 1) & 3;
    const blockSize = blockHeader >>> 3;
    if (blockType === 3) return -1;
    pos += blockType === 1 ? 1 : blockSize;
    if (pos > limit) return -1;
    if (lastBlock === 1) break;
  }
  pos += hasChecksum ? 4 : 0;
  return pos <= limit ? pos : -1;
}

/**
 * Walk concatenated zstd frames in `buffer`, invoking `onFrame` for each
 * decompressed UTF-8 chunk so callers can stream without materializing one
 * giant concatenated string or full event array in memory.
 * @param {Buffer} buffer - raw file bytes.
 * @param {(chunk: string) => void} onFrame - per-frame callback.
 * @returns {{ ok: boolean, truncated: boolean, frameCount: number }} decode outcome.
 */
function streamZstdFrames(buffer, onFrame) {
  if (!Buffer.isBuffer(buffer)) return { ok: false, truncated: false, frameCount: 0 };
  if (buffer.length === 0) return { ok: true, truncated: false, frameCount: 0 };
  if (buffer.length > MAX_SESSION_LOG_BYTES) return { ok: false, truncated: true, frameCount: 0 };
  const offsets = [];
  let index = buffer.indexOf(ZSTD_MAGIC, 0);
  while (index !== -1) {
    if (offsets.length >= MAX_MAGIC_OFFSETS) return { ok: false, truncated: true, frameCount: 0 };
    offsets.push(index);
    index = buffer.indexOf(ZSTD_MAGIC, index + 4);
  }
  if (offsets.length === 0) return { ok: false, truncated: false, frameCount: 0 };
  let decodedBytes = 0;
  let frameCount = 0;
  let probes = 0;
  let lastDecodedEnd = 0;
  const probeBudget = Math.min(MAX_TOTAL_PROBES, offsets.length + FALSE_POSITIVE_BUDGET);
  for (let i = 0; i < offsets.length; i += 1) {
    const start = offsets[i];
    if (start < lastDecodedEnd) continue;
    const exactEnd = zstdFrameEnd(buffer, start, buffer.length);
    if (exactEnd !== -1) {
      if (probes >= probeBudget) return { ok: false, truncated: true, frameCount };
      probes += 1;
      try {
        const out = zstdDecompressSync(buffer.subarray(start, exactEnd), { maxOutputLength: MAX_FRAME_OUTPUT_BYTES });
        decodedBytes += out.length;
        if (decodedBytes > MAX_TOTAL_OUTPUT_BYTES) return { ok: false, truncated: true, frameCount };
        onFrame(out.toString('utf8'));
        frameCount += 1;
        lastDecodedEnd = exactEnd;
        continue;
      } catch (error) {
        if (error?.code === 'ERR_BUFFER_TOO_LARGE') return { ok: false, truncated: true, frameCount };
      }
    }
    const probeLimit = Math.min(offsets.length, i + 1 + MAX_FRAME_PROBES);
    for (let j = i + 1; j <= probeLimit; j += 1) {
      if (probes >= probeBudget) return { ok: false, truncated: true, frameCount };
      probes += 1;
      const end = j < offsets.length ? offsets[j] : buffer.length;
      if (end <= start) continue;
      if (zstdFrameEnd(buffer, start, end) !== end) continue;
      try {
        const out = zstdDecompressSync(buffer.subarray(start, end), { maxOutputLength: MAX_FRAME_OUTPUT_BYTES });
        decodedBytes += out.length;
        if (decodedBytes > MAX_TOTAL_OUTPUT_BYTES) return { ok: false, truncated: true, frameCount };
        onFrame(out.toString('utf8'));
        frameCount += 1;
        lastDecodedEnd = end;
        i = j - 1;
        break;
      } catch (error) {
        if (error?.code === 'ERR_BUFFER_TOO_LARGE') return { ok: false, truncated: true, frameCount };
      }
    }
  }
  return { ok: frameCount > 0, truncated: frameCount > 0 && lastDecodedEnd < buffer.length, frameCount };
}

/**
 * Decode a DSH session log made of concatenated zstd frames, returning text
 * alongside explicit truncation/status flags.
 * @param {Buffer} buffer - whole file.
 * @returns {{ text: string, ok: boolean, truncated: boolean }}
 */
export function decodeZstdFramesDetailed(buffer) {
  const parts = [];
  const status = streamZstdFrames(buffer, chunk => parts.push(chunk));
  return { text: parts.join(''), ok: status.ok, truncated: status.truncated };
}

/**
 * Decode a DSH session log made of concatenated zstd frames.
 * @param {Buffer} buffer - whole file.
 * @returns {string} concatenated plain text.
 */
export function decodeZstdFrames(buffer) {
  return decodeZstdFramesDetailed(buffer).text;
}

/**
 * Stream-scan one zstd-compressed session buffer to collect visible and called
 * tools without concatenating all frames or retaining unrelated events.
 * @param {Buffer} buffer - raw session log bytes.
 * @returns {{ ok: boolean, truncated: boolean, visible: Set<string>, called: Set<string> }}
 */
export function scanSessionBuffer(buffer) {
  const visible = new Set();
  const called = new Set();
  let carry = '';
  const processLine = (line) => {
    if (line.length === 0) return;
    if (
      !line.includes('request/header')
      && !line.includes('tool/call')
      && !line.includes('tool/ptc-dispatch')
    ) {
      return;
    }
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event === null || typeof event !== 'object') return;
    const data = payloadOf(event);
    if (event.type === 'request/header') {
      const tools = data?.header?.tools ?? data?.tools;
      if (Array.isArray(tools)) {
        for (const tool of tools) if (typeof tool?.name === 'string') visible.add(tool.name);
      }
    } else if (event.type === 'tool/call' || event.type === 'tool/ptc-dispatch') {
      if (typeof data?.name === 'string') called.add(data.name);
    }
  };
  const status = streamZstdFrames(buffer, chunk => {
    const text = carry.length > 0 ? carry + chunk : chunk;
    let cursor = 0;
    const length = text.length;
    while (cursor < length) {
      const stop = text.indexOf('\n', cursor);
      if (stop === -1) break;
      if (stop > cursor) processLine(text.slice(cursor, stop));
      cursor = stop + 1;
    }
    carry = cursor < length ? text.slice(cursor) : '';
  });
  if (carry.length > 0) processLine(carry);
  return { ok: status.ok, truncated: status.truncated, visible, called };
}

/**
 * Parse JSON lines, ignoring unreadable lines.
 * @param {string} text - plain session log.
 * @returns {object[]} events.
 */
export function parseEventLines(text) {
  const events = [];
  // Walk the string with indexOf instead of `split('\n')`: split materialises
  // every line as a separate string before the loop starts, roughly doubling
  // the peak memory of a large log. Each slice here is handed to JSON.parse and
  // released immediately.
  let cursor = 0;
  const length = text.length;
  while (cursor < length) {
    let stop = text.indexOf('\n', cursor);
    if (stop === -1) stop = length;
    if (stop > cursor) {
      const line = text.slice(cursor, stop);
      try {
        const value = JSON.parse(line);
        if (value !== null && typeof value === 'object') events.push(value);
      } catch {
        // A torn final frame or a non-JSON line is skipped.
      }
    }
    cursor = stop + 1;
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
    if (event === null || typeof event !== 'object') continue;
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

/** Copy valid tool names from a parsed `tg_load_tools` result body into `loaded`. */
function recordLoadedFromBody(loaded, body) {
  // Partial-success calls report ok:false alongside the valid subset in
  // loaded/alreadyLoaded; fully refused batches leave both arrays empty.
  for (const field of ['loaded', 'alreadyLoaded']) {
    for (const name of Array.isArray(body[field]) ? body[field] : []) {
      if (typeof name === 'string') loaded.add(name);
    }
  }
}

/**
 * Pure single-event transition for `ReadonlySessionData.evaluateState()`.
 *
 * Unrelated events return the incoming state reference unchanged (zero
 * allocation). Events belonging to `tg_load_tools` copy only the mutated
 * collection so cached fold states remain safe for concurrent readers.
 */
function applyLoadedFoldEvent(state, event) {
  if (event === null || typeof event !== 'object') return state;
  const data = payloadOf(event);
  if (event.type === 'tool/call') {
    if (data?.name !== LOADER_TOOL || typeof data.callId !== 'string') return state;
    const pendingCalls = new Map(state.pendingCalls);
    pendingCalls.set(data.callId, data.arguments);
    return { ...state, pendingCalls };
  }
  if (event.type === 'tool/result') {
    const callId = data?.message?.source?.callId;
    if (typeof callId !== 'string' || !state.pendingCalls.has(callId)) return state;
    const argumentsText = state.pendingCalls.get(callId);
    const pendingCalls = new Map(state.pendingCalls);
    pendingCalls.delete(callId);
    if (data.message.isError === true) return { ...state, pendingCalls };
    const body = resultBody(data.message);
    if (body !== undefined) {
      const loaded = new Set(state.loaded);
      recordLoadedFromBody(loaded, body);
      return { ...state, loaded, pendingCalls };
    }
    return { ...state, unexpandedArgs: [...state.unexpandedArgs, argumentsText], pendingCalls };
  }
  if (event.type === 'tool/ptc-dispatch') {
    if (data?.name !== LOADER_TOOL || data.isError === true) return state;
    // `tool/ptc-dispatch` reuses the `tool/result` vocabulary: the loader's
    // answer is in `content`, and there is no `result` field. The legacy read
    // stays as a fallback for records written by older plugin versions.
    const message = data.content !== undefined ? data : data.result;
    const body = resultBody(message);
    if (body !== undefined) {
      const loaded = new Set(state.loaded);
      recordLoadedFromBody(loaded, body);
      return { ...state, loaded };
    }
    return { ...state, unexpandedArgs: [...state.unexpandedArgs, data.arguments] };
  }
  return state;
}

/**
 * Singleton `SessionStateDefinition` for DSH's session fold cache.
 *
 * Registered with `ctx.sessionData` when the host exposes it (0.4+) and read
 * through `session.readonlyView().getState(key)`. Older hosts still use the
 * removed `evaluateState()` path as a legacy fallback. Kept module-level
 * (independent of `presetId`) because the fold cache is keyed by definition
 * object identity.
 */
export const LOADED_STATE_DEFINITION = Object.freeze({
  key: 'tool-governance:loaded',
  init: () => ({
    loaded: new Set(),
    unexpandedArgs: [],
    pendingCalls: new Map(),
  }),
  apply: applyLoadedFoldEvent,
});

/**
 * Materialize an owned `Set<string>` from the read-only state returned by
 * `evaluateState(LOADED_STATE_DEFINITION)`, expanding any body-less calls.
 * @param {unknown} foldState - state returned by `evaluateState()`.
 * @param {(argumentsText: unknown, clusterIds: string[]) => string[]} expand - expands one call to tool names.
 * @returns {{ readable: boolean, loaded: Set<string> }}
 */
export function materializeLoadedFold(foldState, expand) {
  if (
    foldState === null
    || typeof foldState !== 'object'
    || !(foldState.loaded instanceof Set)
    || !Array.isArray(foldState.unexpandedArgs)
  ) {
    return { readable: false, loaded: new Set() };
  }
  const loaded = new Set();
  for (const name of foldState.loaded) {
    if (typeof name === 'string') loaded.add(name);
  }
  if (typeof expand === 'function') {
    for (const argumentsText of foldState.unexpandedArgs) {
      for (const name of expand(argumentsText, [])) {
        if (typeof name === 'string') loaded.add(name);
      }
    }
  }
  return { readable: true, loaded };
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
    if (event === null || typeof event !== 'object') continue;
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
      recordLoadedFromBody(loaded, body);
      return;
    }
    if (typeof expand !== 'function') return;
    const expanded = expand(argumentsText, []);
    if (expanded !== null && expanded !== undefined && typeof expanded[Symbol.iterator] === 'function') {
      for (const name of expanded) {
        if (typeof name === 'string') loaded.add(name);
      }
    }
  };
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue;
    const data = payloadOf(event);
    if (event.type === 'tool/call') {
      if (data?.name !== LOADER_TOOL || typeof data.callId !== 'string') continue;
      const outcome = results.get(data.callId);
      if (outcome === undefined || outcome.failed) continue;
      record(outcome.body, data.arguments);
    } else if (event.type === 'tool/ptc-dispatch') {
      if (data?.name !== LOADER_TOOL || data.isError === true) continue;
      // `tool/ptc-dispatch` reuses the `tool/result` vocabulary: the loader's
      // answer is in `content`, and there is no `result` field. The legacy read
      // stays as a fallback for records written by older plugin versions.
      const message = data.content !== undefined ? data : data.result;
      record(resultBody(message), data.arguments);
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
    const workspacePath = join(root, workspace.name);
    let sessions;
    try {
      sessions = await readdir(workspacePath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const session of sessions) {
      if (!session.isDirectory()) continue;
      const path = join(workspacePath, session.name, 'session.v4.jsonl.zstd');
      try {
        const info = await stat(path);
        if (!info.isFile()) continue;
        files.push({ path, mtimeMs: info.mtimeMs, size: info.size });
      } catch {
        // Sessions without a v4 log are simply not sampled.
      }
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const maxFiles = limit === undefined ? files.length : (Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0);
  return files.slice(0, maxFiles);
}

/**
 * Read a session file via an open handle after validating its live size to
 * avoid TOCTOU overruns between `listSessionLogs()` and read time.
 * @param {string} path - session log file path.
 * @returns {Promise<Buffer>} bounded file buffer.
 */
async function readBoundedSessionFile(path) {
  const handle = await open(path, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('session log is not a regular file');
    if (info.size > MAX_SESSION_LOG_BYTES) throw new Error('session log exceeds the size limit');
    const buffer = await handle.readFile();
    if (buffer.length > MAX_SESSION_LOG_BYTES) throw new Error('session log exceeds the size limit');
    return buffer;
  } finally {
    await handle.close();
  }
}

/**
 * Aggregate tool frequency across recent session logs.
 * @param {object} input - scan input.
 * @param {string} input.root - sessions directory.
 * @param {number} input.limit - maximum sessions to sample.
 * @param {(done: number, total: number) => void} [input.onProgress] - progress callback.
 * `visibleSessions` counts sessions where the tool was offered in a request
 * header *or* called. A tool can be called without ever appearing in a header
 * (PTC inner dispatch, or a deferred tool unlocked after the last sampled
 * header), so dividing by the header-only count could produce rates above 100%.
 *
 * @returns {Promise<{ available: boolean, sessions: number, sampled: number, files: number, failures: number, tools: Record<string, { visibleSessions: number, callSessions: number }> }>}
 */
export async function scanHistory({ root, limit, onProgress }) {
  const logs = await listSessionLogs(root, limit);
  // Plain object (so JSON and deepEqual match everywhere), with every write
  // through `defineProperty`: a session log naming a tool `__proto__` must stay
  // a data key and never reach `Object.prototype`.
  const tools = {};
  const bump = (name, field) => {
    if (!Object.hasOwn(tools, name)) {
      Object.defineProperty(tools, name, {
        value: { visibleSessions: 0, callSessions: 0 },
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    tools[name][field] += 1;
  };
  let sampled = 0;
  let failures = 0;
  for (let index = 0; index < logs.length; index += 1) {
    try {
      if (logs[index].size > MAX_SESSION_LOG_BYTES) throw new Error('session log exceeds the size limit');
      const buffer = await readBoundedSessionFile(logs[index].path);
      const scanned = scanSessionBuffer(buffer);
      // A log that could not be decoded or hit truncation/bomb caps is a
      // failed sample, not an empty/partial one.
      if (!scanned.ok || scanned.truncated) throw new Error('session log could not be decoded completely');
      const offered = new Set([...scanned.visible, ...scanned.called]);
      for (const name of offered) bump(name, 'visibleSessions');
      for (const name of scanned.called) bump(name, 'callSessions');
      sampled += 1;
    } catch {
      failures += 1;
    }
    onProgress?.(index + 1, logs.length);
    // Yield after every file so large synchronous zstd frames never stall
    // the event loop across consecutive logs.
    await new Promise(resolve => setImmediate(resolve));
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
