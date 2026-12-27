/**
 * Session-log reading: multi-frame zstd decoding, history frequency, and
 * `tg_load_tools` replay for resume/fork.
 * @module tool-governance/core/sessions
 */
import { readdir, readFile, stat } from 'node:fs/promises';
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
export function decodeZstdFrames(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  if (buffer.length > MAX_SESSION_LOG_BYTES) return '';
  const offsets = [];
  let index = buffer.indexOf(ZSTD_MAGIC, 0);
  while (index !== -1) {
    if (offsets.length >= MAX_MAGIC_OFFSETS) return '';
    offsets.push(index);
    index = buffer.indexOf(ZSTD_MAGIC, index + 4);
  }
  if (offsets.length === 0) return '';
  const parts = [];
  let decodedBytes = 0;
  let probes = 0;
  const probeBudget = Math.min(MAX_TOTAL_PROBES, offsets.length + FALSE_POSITIVE_BUDGET);
  for (let i = 0; i < offsets.length; i += 1) {
    const start = offsets[i];
    // Extend past any false-positive magic sequence embedded inside a valid
    // frame's compressed payload before giving up on this frame start.
    const probeLimit = Math.min(offsets.length, i + 1 + MAX_FRAME_PROBES);
    for (let j = i + 1; j <= probeLimit; j += 1) {
      if (probes >= probeBudget) return parts.join('');
      probes += 1;
      // `j === offsets.length` means EOF, the end of the final frame.
      const end = j < offsets.length ? offsets[j] : buffer.length;
      if (end <= start) continue;
      try {
        const out = zstdDecompressSync(buffer.subarray(start, end), { maxOutputLength: MAX_FRAME_OUTPUT_BYTES });
        // Count the decoded *bytes*, not UTF-16 code units: `text.length`
        // under-counts CJK text by a third and four-byte emoji by four, so a
        // log of Chinese tool descriptions could pass the total cap at 1.3x
        // the intended size.
        decodedBytes += out.length;
        if (decodedBytes > MAX_TOTAL_OUTPUT_BYTES) return parts.join('');
        parts.push(out.toString('utf8'));
        i = j - 1;
        break;
      } catch (error) {
        // An oversized frame is a decompression bomb, not a false positive:
        // stop instead of probing the rest of the file.
        if (error?.code === 'ERR_BUFFER_TOO_LARGE') return parts.join('');
        // Otherwise this end cut inside a real frame, or `start` was no frame.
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
    if (data?.name !== LOADER_TOOL || data.isError !== false) return state;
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
    for (const name of expand(argumentsText, [])) loaded.add(name);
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
      if (data?.name !== LOADER_TOOL || data.isError !== false) continue;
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
        files.push({ path, mtimeMs: info.mtimeMs, size: info.size });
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
      const buffer = await readFile(logs[index].path);
      const text = decodeZstdFrames(buffer);
      // A log that could not be decoded (oversized, magic flood, bomb) is a
      // failed sample, not an empty one: counting it as sampled diluted the
      // frequency table with sessions that contributed nothing.
      if (text.length === 0 && buffer.length > 0) throw new Error('session log could not be decoded');
      const { visible, called } = collectSessionTools(parseEventLines(text));
      const offered = new Set([...visible, ...called]);
      for (const name of offered) bump(name, 'visibleSessions');
      for (const name of called) bump(name, 'callSessions');
      sampled += 1;
    } catch {
      failures += 1;
    }
    onProgress?.(index + 1, logs.length);
    // Yield every 4 files instead of 16: a batch of large logs decoded
    // synchronously held the event loop for hundreds of milliseconds.
    if (index % 4 === 3) await new Promise(resolve => setImmediate(resolve));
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
