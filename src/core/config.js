/**
 * Policy file (`tool-governance.json`) parsing, validation, and atomic writes.
 *
 * The file is sparse: a preset absent from `presets` behaves as passthrough,
 * and a tool absent from `presets[id].tools` is `resident`. An unknown future
 * schema version is never rewritten; the plugin degrades to zero intervention.
 * @module tool-governance/core/config
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';

/** Supported policy schema version. */
export const SCHEMA_VERSION = 1;

/** Preset governance modes. */
export const MODES = Object.freeze(['passthrough', 'governance', 'preset-only']);

/** Per-tool states inside `governance`. */
export const TOOL_STATES = Object.freeze(['resident', 'slim', 'deferred', 'disabled']);

/** Governance scope over subagents (`fork-only` default, or `all`). */
export const SUBAGENT_SCOPES = Object.freeze(['fork-only', 'all']);

/** Default governance scope: cover main session + seeded `subagent_fork` children to preserve Prompt Cache alignment. */
export const DEFAULT_SUBAGENT_SCOPE = 'fork-only';

/** Reserved PTC program entry; never configurable or deniable. */
export const RESERVED_TOOL = 'run_code';

/** Tool the plugin registers for on-demand loading. */
export const LOADER_TOOL = 'tg_load_tools';

/** An empty, valid policy. */
export function emptyPolicy() {
  return { schemaVersion: SCHEMA_VERSION, presets: {} };
}

/**
 * Define an own enumerable data property, even for `__proto__`.
 *
 * `target[key] = value` routes `__proto__` through the prototype setter, which
 * either silently drops the entry or pollutes the prototype. A plain-object
 * result (not `Object.create(null)`) keeps `deepStrictEqual` and JSON output
 * identical for every normal key.
 * @param {object} target - object to mutate.
 * @param {string} key - property name.
 * @param {unknown} value - property value.
 * @returns {object} `target`.
 */
export function setOwn(target, key, value) {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
  return target;
}

/**
 * Resolve the policy file for one profile directory.
 * @param {string | undefined} profileDir - `ctx.profileContext.dir` when available.
 * @param {string | undefined} profileName - `ctx.profileContext.name`.
 * @param {string} home - DSH home directory.
 * @returns {string} absolute policy path.
 */
export function policyPath(profileDir, profileName, home) {
  if (typeof profileDir === 'string' && profileDir.length > 0) {
    return join(profileDir, 'tool-governance.json');
  }
  const name = typeof profileName === 'string' && profileName.length > 0 ? profileName : 'web';
  return join(home, 'profiles', name, 'tool-governance.json');
}

/** One string array cleaned of empty strings, duplicates, and reserved names. */
function stringList(value) {
  if (!Array.isArray(value)) return undefined;
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    if (name.length === 0 || name === RESERVED_TOOL || out.includes(name)) continue;
    out.push(name);
  }
  return out;
}

/**
 * Normalize one preset policy; invalid fields are dropped with a warning.
 * @param {unknown} raw - parsed value.
 * @param {string} presetId - owning preset, for warning text.
 * @param {string[]} warnings - accumulated warnings.
 * @returns {object} normalized policy.
 */
function normalizePreset(raw, presetId, warnings) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  if (source !== raw) warnings.push(`preset "${presetId}" is not an object, treated as passthrough`);
  let mode = source.mode;
  if (!MODES.includes(mode)) {
    if (mode !== undefined) warnings.push(`preset "${presetId}": unknown mode ${JSON.stringify(mode)}, fell back to passthrough`);
    mode = 'passthrough';
  }
  const out = { mode };
  if (source.subagents !== undefined) {
    if (SUBAGENT_SCOPES.includes(source.subagents)) {
      out.subagents = source.subagents;
    } else if (source.subagents === 'skip') {
      warnings.push(`preset "${presetId}": legacy subagents "skip" was removed, fell back to ${DEFAULT_SUBAGENT_SCOPE}`);
    } else {
      warnings.push(`preset "${presetId}": unknown subagents ${JSON.stringify(source.subagents)}, fell back to ${DEFAULT_SUBAGENT_SCOPE}`);
    }
  }
  if (source.tools !== undefined) {
    if (source.tools === null || typeof source.tools !== 'object' || Array.isArray(source.tools)) {
      warnings.push(`preset "${presetId}": "tools" is not an object, ignored`);
    } else {
      // `setOwn` (not `tools[name] = state`): a configured tool named
      // `__proto__` must become data, not a prototype assignment.
      const tools = {};
      for (const [name, state] of Object.entries(source.tools)) {
        if (name === RESERVED_TOOL || name === LOADER_TOOL) continue;
        if (!TOOL_STATES.includes(state)) {
          warnings.push(`preset "${presetId}": tool "${name}" has unknown state ${JSON.stringify(state)}, treated as resident`);
          continue;
        }
        if (state !== 'resident') setOwn(tools, name, state);
      }
      out.tools = tools;
    }
  }
  const keep = stringList(source.keep);
  if (keep !== undefined) out.keep = keep;
  const keepPrefixes = stringList(source.keepPrefixes);
  if (keepPrefixes !== undefined) out.keepPrefixes = keepPrefixes;
  return out;
}

/**
 * Validate one preset body arriving from the HTTP surface.
 *
 * Reading a file stays lenient (`normalizePolicy` drops bad fields), but a
 * write must not turn a typo into a silently wiped policy: an unknown mode
 * would otherwise persist as passthrough with no tools.
 * @param {unknown} body - candidate preset policy.
 * @returns {string[]} problems; empty when the body is acceptable.
 */
export function validatePresetBody(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return ['body must be a preset policy object'];
  const problems = [];
  if (!MODES.includes(body.mode)) problems.push(`mode must be one of ${MODES.join(', ')}`);
  if (body.subagents !== undefined && !SUBAGENT_SCOPES.includes(body.subagents)) {
    problems.push(`subagents must be one of ${SUBAGENT_SCOPES.join(', ')}`);
  }
  if (body.tools !== undefined) {
    if (body.tools === null || typeof body.tools !== 'object' || Array.isArray(body.tools)) {
      problems.push('tools must be an object');
    } else {
      for (const [name, state] of Object.entries(body.tools)) {
        if (!TOOL_STATES.includes(state)) problems.push(`tool "${name}" has unknown state ${JSON.stringify(state)}`);
      }
    }
  }
  for (const key of ['keep', 'keepPrefixes']) {
    const value = body[key];
    if (value !== undefined && (!Array.isArray(value) || value.some(item => typeof item !== 'string'))) {
      problems.push(`${key} must be an array of strings`);
    } else if (Array.isArray(value) && value.some(item => item.trim().length === 0)) {
      // An empty prefix would match every tool name, so it is not a harmless typo.
      problems.push(`${key} must not contain an empty entry`);
    }
  }
  return problems;
}

/**
 * Validate and normalize a whole policy document.
 * @param {unknown} raw - parsed JSON value.
 * @returns {{ policy: object, warnings: string[], corrupt: boolean }}
 */
export function normalizePolicy(raw) {
  const warnings = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { policy: emptyPolicy(), warnings: ['policy document is not an object; running with zero intervention'], corrupt: true };
  }
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    if (typeof raw.schemaVersion === 'number' && raw.schemaVersion > SCHEMA_VERSION) {
      return {
        policy: emptyPolicy(),
        warnings: [`policy schemaVersion ${raw.schemaVersion} is newer than supported ${SCHEMA_VERSION}; refusing to rewrite and running with zero intervention`],
        corrupt: true,
      };
    }
    warnings.push(`policy schemaVersion ${JSON.stringify(raw.schemaVersion)} is not ${SCHEMA_VERSION}; running with zero intervention`);
    return { policy: emptyPolicy(), warnings, corrupt: true };
  }
  // `setOwn` below: a preset literally named `__proto__` must be a data
  // entry, never an assignment into `Object.prototype`.
  const presets = {};
  if (raw.presets !== undefined) {
    if (raw.presets === null || typeof raw.presets !== 'object' || Array.isArray(raw.presets)) {
      warnings.push('"presets" is not an object; running with zero intervention');
      return { policy: emptyPolicy(), warnings, corrupt: true };
    }
    for (const [presetId, preset] of Object.entries(raw.presets)) {
      if (presetId.trim().length === 0) continue;
      setOwn(presets, presetId, normalizePreset(preset, presetId, warnings));
    }
  }
  const policy = { schemaVersion: SCHEMA_VERSION, presets };
  if (typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0) policy.updatedAt = raw.updatedAt;
  return { policy, warnings, corrupt: false };
}

/**
 * Read the policy file synchronously. A missing file is the empty policy;
 * unreadable or malformed content degrades to the empty policy without
 * overwriting the original bytes.
 * @param {string} path - policy path.
 * @returns {{ policy: object, warnings: string[], corrupt: boolean, exists: boolean, readable: boolean }}
 */
export function readPolicy(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { policy: emptyPolicy(), warnings: [], corrupt: false, exists: false, readable: true };
    }
    // The file exists but cannot be read. It must not be mistaken for an
    // uninitialized profile: initialization would overwrite it without a backup.
    return {
      policy: emptyPolicy(),
      warnings: [`cannot read policy file ${path}: ${error?.message ?? error}`],
      corrupt: true,
      exists: true,
      readable: false,
    };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return {
      policy: emptyPolicy(),
      warnings: [`policy file ${path} is not valid JSON: ${error?.message ?? error}`],
      corrupt: true,
      exists: true,
      readable: true,
    };
  }
  return { ...normalizePolicy(raw), exists: true, readable: true };
}

/**
 * Write one policy atomically: temp file, fsync, rename.
 * @param {string} path - target path.
 * @param {object} policy - policy document.
 * @returns {{ schemaVersion: number, updatedAt: string, presets: object }} the document written.
 */
export function writePolicy(path, policy) {
  const document = {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    presets: policy.presets ?? {},
  };
  mkdirSync(dirname(path), { recursive: true });
  // Unpredictable name + O_EXCL: two writers (or a pre-created symlink) can
  // never share or hijack the temporary file.
  const tmp = `${path}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  try {
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      writeSync(fd, `${JSON.stringify(document, null, 2)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
    syncDirectory(dirname(path));
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // Already renamed or never created.
    }
    throw error;
  }
  return document;
}

/** Best-effort directory entry durability after a rename. */
function syncDirectory(dir) {
  try {
    const fd = openSync(dir, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Not every platform permits opening a directory; the file itself is synced.
  }
}

/**
 * Policy of one preset, defaulting to passthrough.
 * @param {object} policy - whole policy.
 * @param {string} presetId - preset identity.
 * @returns {{ mode: string, subagents: string, tools: Record<string,string>, keep: string[], keepPrefixes: string[] }}
 */
export function presetPolicy(policy, presetId) {
  const found = policy?.presets?.[presetId];
  return {
    mode: MODES.includes(found?.mode) ? found.mode : 'passthrough',
    subagents: SUBAGENT_SCOPES.includes(found?.subagents) ? found.subagents : DEFAULT_SUBAGENT_SCOPE,
    tools: found?.tools ?? {},
    keep: found?.keep ?? [],
    keepPrefixes: found?.keepPrefixes ?? [],
  };
}

/**
 * Replace one preset entry, preserving fields of other presets.
 * @param {object} policy - whole policy (not mutated).
 * @param {string} presetId - preset identity.
 * @param {object} patch - validated preset policy.
 * @returns {object} a new policy document.
 */
export function withPreset(policy, presetId, patch) {
  return {
    ...policy,
    presets: { ...(policy.presets ?? {}), [presetId]: patch },
  };
}
