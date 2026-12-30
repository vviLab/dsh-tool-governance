/**
 * Host capability-probing helpers, tool definition unwrapping/slimming,
 * HTTP JSON I/O, and error path redaction shared across runtime modules.
 * @module tool-governance/runtime/host-tools
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { LOADER_TOOL, RESERVED_TOOL } from '../core/config.js';
import { isConflictLoader } from '../core/policy.js';

/** Maximum accepted HTTP request body size (1 MiB). */
export const MAX_BODY = 1 << 20;

/**
 * Shipped catalog summaries (`src/data/summaries.json`). A missing or broken
 * file degrades to the deterministic rule instead of failing the catalog.
 * @returns {Array<{ name: string, prefix: string, summary: string }>} entries.
 */
export function loadCatalogSummaries() {
  try {
    const file = new URL('../data/summaries.json', import.meta.url);
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed?.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

/** Resolve a Cordis service without throwing when it is absent. */
export function service(ctx, key) {
  try {
    if (typeof ctx?.get === 'function') return ctx.get(key);
    return ctx?.[key];
  } catch {
    return undefined;
  }
}

/** Names of a definition list. */
export function namesOf(definitions) {
  const out = new Set();
  for (const definition of definitions ?? []) {
    if (typeof definition?.name === 'string') out.add(definition.name);
  }
  return out;
}

/**
 * Resolve underlying tool definitions visible to a scope, bypassing any PTC
 * root wrapper (`[run_code]`) when the host exposes `tools.visible()`. Falls
 * back to `tools.getAll()` on older hosts.
 */
export function definitionsIn(tools, scope) {
  if (typeof tools?.visible === 'function') {
    const map = scope === undefined ? tools.visible() : tools.visible(scope);
    const defs = [];
    if (map !== null && map !== undefined && typeof map[Symbol.iterator] === 'function') {
      for (const [toolName, candidate] of map) {
        if (typeof candidate?.name === 'string') {
          defs.push(candidate);
        } else if (typeof tools?.registered === 'function') {
          try {
            const resolved = scope === undefined
              ? tools.registered(toolName)
              : tools.registered(toolName, scope);
            if (resolved !== undefined) defs.push(resolved);
          } catch {
            // Skip ambiguous candidates that cannot be resolved in this scope.
          }
        }
      }
    }
    return defs;
  }
  if (typeof tools?.getAll === 'function') {
    return (scope === undefined ? tools.getAll() : tools.getAll(scope)) ?? [];
  }
  return [];
}

/** Detect whether a scope's selected root registry exposes the reserved PTC entry (`run_code`). */
export function isPtcRoot(tools, scope) {
  if (typeof tools?.getAll !== 'function') return false;
  try {
    const rootNames = namesOf(scope === undefined ? tools.getAll() : tools.getAll(scope));
    return rootNames.has(RESERVED_TOOL);
  } catch {
    return false;
  }
}

/** Detect an Agent's active root view ('ptc' | 'native' | 'unknown') with capability probing. */
export function detectAgentView(tools, agent) {
  if (typeof tools?.getAll !== 'function') return 'unknown';
  try {
    const viewNames = namesOf(tools.getAll(agent));
    if (viewNames.has(RESERVED_TOOL)) return 'ptc';
    return viewNames.size > 0 ? 'native' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Resolve one underlying tool definition in a scope, preferring
 * `tools.registered()` (which bypasses a PTC root wrapper) and falling back to
 * `tools.get()` on older hosts.
 */
export function definitionOf(tools, scope, name) {
  try {
    if (typeof tools?.registered === 'function') {
      const found = scope !== undefined ? tools.registered(name, scope) : tools.registered(name);
      if (found !== undefined) return found;
      return scope !== undefined ? tools.registered(name) : undefined;
    }
    const found = typeof tools?.get === 'function' ? tools.get(name, scope) : undefined;
    if (found !== undefined) return found;
    return typeof tools?.get === 'function' ? tools.get(name) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Unwrap `EnvironmentToolRegistry` (or prior wrapper) `origin` chains to
 * obtain the underlying registered ToolDefinition before deriving a shadow
 * copy; re-registering an already-wrapped definition would wrap it twice.
 */
export function unwrapOrigin(def) {
  let raw = def;
  const seen = new Set();
  while (raw && typeof raw === 'object' && raw.origin && !seen.has(raw.origin)) {
    seen.add(raw);
    raw = raw.origin;
  }
  return raw;
}

/** True when the tool's `description` is a dynamic getter on the definition or its prototype chain. */
export function hasDynamicDescription(def) {
  let cur = unwrapOrigin(def);
  while (cur && cur !== Object.prototype) {
    const desc = Object.getOwnPropertyDescriptor(cur, 'description');
    if (desc !== undefined) return typeof desc.get === 'function';
    cur = Object.getPrototypeOf(cur);
  }
  return false;
}

/**
 * Derive a zero-loss shallow copy overriding only top-level `description`,
 * preserving prototype, parameter schema, `execute`, `output`, `guidance`
 * and `origin` lineage.
 */
export function copySlimDefinition(def, slimDescription) {
  const raw = unwrapOrigin(def);
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  descriptors.description = {
    value: slimDescription,
    enumerable: true,
    configurable: true,
    writable: false,
  };
  descriptors.origin = {
    value: raw,
    enumerable: true,
    configurable: true,
    writable: false,
  };
  return Object.create(Object.getPrototypeOf(raw), descriptors);
}

/** Determine whether a tool is eligible for `slim` resident shadowing. */
export function slimEligibilityOf(name, { exempt = false, upstream = false, conflictLoader = false, definition, dynamicDescription = false } = {}) {
  if (name === RESERVED_TOOL || name === LOADER_TOOL) return { eligible: false, reason: 'reserved' };
  if (conflictLoader || isConflictLoader(name)) return { eligible: false, reason: 'conflict-loader' };
  if (exempt) return { eligible: false, reason: 'exempt' };
  if (upstream) return { eligible: false, reason: 'upstream' };
  if (dynamicDescription === true || (definition !== undefined && hasDynamicDescription(definition))) {
    return { eligible: false, reason: 'dynamic-description' };
  }
  return { eligible: true, reason: null };
}

/** An error carrying the HTTP status the route should report. */
export function httpError(status, message) {
  const error = new Error(message);
  error.httpStatus = status;
  return error;
}

/** Read a bounded JSON request body, supporting both Buffer and string chunks. */
export async function readJsonBody(req, maxBytes = MAX_BODY) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    size += buf.length;
    if (size > maxBytes) throw httpError(413, 'request body too large');
    chunks.push(buf);
  }
  if (size === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw httpError(400, `invalid body: ${error?.message ?? error}`);
  }
}

/**
 * Redact absolute filesystem paths and user home prefixes from text surfaced
 * over the HTTP API so local account layouts never leak to browser storage or
 * screenshots.
 * @param {string} text - raw diagnostic or error text.
 * @returns {string} redacted text.
 */
export function redactText(text) {
  let out = String(text ?? '');
  const homes = new Set([process.env.HOME, process.env.USERPROFILE, homedir()].filter(v => typeof v === 'string' && v.length > 0));
  for (const home of homes) {
    out = out.split(home).join('~');
  }
  // Quoted POSIX paths that may contain spaces (e.g. open '/Users/a b/.dsh/x.json').
  out = out.replace(/(['"])(\/(?:[^'"\r\n/]+\/)+[^'"\r\n/]*)\1/gu, (_m, quote, path) => `${quote}…/${path.slice(path.lastIndexOf('/') + 1)}${quote}`);
  // Unquoted POSIX absolute paths.
  out = out.replace(/(?<![\w~])\/(?:[\w.@+-]+\/)+[\w.@+-]*/gu, match => `…/${match.slice(match.lastIndexOf('/') + 1)}`);
  // Windows drive-letter paths (e.g. C:\Users\name\.dsh\file.json).
  out = out.replace(/[A-Za-z]:\\(?:[^\s'"\\]+\\)+[^\s'"\\]*/gu, match => `…\\${match.slice(match.lastIndexOf('\\') + 1)}`);
  return out;
}

/**
 * Make an unexpected error safe for the HTTP client.
 * @param {unknown} error - thrown value.
 * @returns {string} redacted message.
 */
export function redactError(error) {
  return redactText(String(error?.message ?? error ?? 'internal error'));
}

/** Send one JSON response if headers have not already been committed. */
export function sendJson(res, status, value) {
  if (res === undefined || res === null || res.headersSent === true || res.writableEnded === true) return;
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

/** Send one redacted JSON error response. */
export function sendError(res, status, message) {
  sendJson(res, status, { ok: false, error: redactText(String(message ?? 'internal error')) });
}
