/**
 * Tool origin resolver: combines runtime scope layers, MCP naming conventions,
 * and a cached best-effort static scan of loaded Cordis/preset plugin entries.
 *
 * Zero external dependencies; every filesystem or loader probe degrades safely
 * to scope-only attribution without throwing.
 * @module tool-governance/core/tool-sources
 */
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOADER_TOOL, RESERVED_TOOL } from './config.js';
import { mcpServerOf } from './clusters.js';
import { extractCompositionModules } from './preset-capabilities.js';

export { mcpServerOf };

/** Max file size (bytes) read during static plugin scanning. */
const MAX_SCAN_BYTES = 1024 * 1024;
/** Entry files below this size with no direct registrations may follow 1-hop relative re-exports. */
const THIN_ENTRY_MAX_BYTES = 8192;
/** Max relative re-export files followed per thin entry module. */
const MAX_BARREL_HOPS = 12;

const TOOL_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_.:-]{0,127}$/;

/** Packages that never register model-facing tools (UI bundles, self, etc.). */
function shouldSkipSpecifier(specifier) {
  if (typeof specifier !== 'string') return true;
  const trimmed = specifier.trim();
  if (trimmed.length === 0) return true;
  if (trimmed === 'tool-governance' || trimmed.endsWith('/dsh-tool-governance') || trimmed === 'dsh-tool-governance') {
    return true;
  }
  if (/dsh-client-ui-/u.test(trimmed)) return true;
  return false;
}

/**
 * Resolve a simple identifier back to a string literal within the same JS file
 * (handles `const NAME = "foo"` and Schemastery `toolName: z.string().default("foo")`).
 * @param {string} source - JS file contents.
 * @param {string} ident - identifier name.
 * @returns {string | null} resolved literal, or null.
 */
function resolveIdentifierLiteral(source, ident) {
  const escaped = ident.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const assignRe = new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*(['"\`])([a-zA-Z][a-zA-Z0-9_.:-]{0,127})\\1`, 'u');
  const assignMatch = assignRe.exec(source);
  if (assignMatch !== null) return assignMatch[2];
  const defaultRe = new RegExp(`\\b${escaped}\\s*:\\s*[^\\n,]{0,80}?\\.default\\(\\s*(['"\`])([a-zA-Z][a-zA-Z0-9_.:-]{0,127})\\1\\s*\\)`, 'u');
  const defaultMatch = defaultRe.exec(source);
  if (defaultMatch !== null) return defaultMatch[2];
  return null;
}

/**
 * Extract tool names statically registered in one JS source file.
 * Matches `defineTool({ name: ... })` and `tools.register({ name: ... })`
 * with either string literals or simple same-file identifier bindings.
 * @param {string} source - JS source code.
 * @returns {Set<string>} discovered tool names.
 */
export function extractRegisteredToolNames(source) {
  const found = new Set();
  if (typeof source !== 'string' || source.length === 0) return found;
  if (!source.includes('defineTool') && !source.includes('tools.register') && !source.includes('tools?.register')) return found;

  const patterns = [
    /\bdefineTool\s*\(\s*\{[^]{0,180}?\bname\s*:\s*(?:(['"`])([a-zA-Z_][a-zA-Z0-9_.:-]{0,127})\1|([A-Za-z_$][A-Za-z0-9_$]*))/gu,
    /\btools\??\.register\s*\(\s*\{[^]{0,180}?\bname\s*:\s*(?:(['"`])([a-zA-Z_][a-zA-Z0-9_.:-]{0,127})\1|([A-Za-z_$][A-Za-z0-9_$]*))/gu,
  ];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(source)) !== null) {
      const literal = match[2];
      const ident = match[3];
      const candidate = literal ?? (ident !== undefined ? resolveIdentifierLiteral(source, ident) : null);
      if (candidate !== null && candidate !== RESERVED_TOOL && candidate !== LOADER_TOOL && TOOL_NAME_PATTERN.test(candidate)) {
        found.add(candidate);
      }
    }
  }
  return found;
}

/**
 * Resolve a module specifier relative to `baseUrl` into an absolute file path.
 * @param {string} specifier - package name, relative path, absolute path, or file URL.
 * @param {string | URL | undefined} baseUrl - resolution base URL or path.
 * @returns {string | null} resolved absolute file path, or null.
 */
function resolveEntryFile(specifier, baseUrl) {
  if (typeof specifier !== 'string' || specifier.trim().length === 0) return null;
  const trimmed = specifier.trim();
  try {
    if (trimmed.startsWith('file://')) return fileURLToPath(trimmed);
    if (isAbsolute(trimmed)) return trimmed;
    const base = baseUrl instanceof URL
      ? baseUrl
      : (typeof baseUrl === 'string' && baseUrl.length > 0
          ? (baseUrl.startsWith('file://') ? baseUrl : resolve(baseUrl))
          : import.meta.url);
    const req = createRequire(base);
    return req.resolve(trimmed);
  } catch {
    return null;
  }
}

/** Read a single JS file if within size bounds. */
function readBoundedFile(filePath) {
  try {
    const info = statSync(filePath);
    if (!info.isFile() || info.size > MAX_SCAN_BYTES) return null;
    return { content: readFileSync(filePath, 'utf8'), mtimeMs: info.mtimeMs };
  } catch {
    return null;
  }
}

/** Collect up to `MAX_BARREL_HOPS` relative JS re-exports (single or multi-line) from a thin barrel entry. */
function relativeSpecifiers(source) {
  const out = [];
  const re = /\b(?:import|export)\b[^;'"]{0,240}\bfrom\s*(['"])(\.\.?\/[^'"]+)\1/gu;
  let match;
  while ((match = re.exec(source)) !== null && out.length < MAX_BARREL_HOPS) {
    out.push(match[2]);
  }
  return out;
}

/** Probe candidate JS file paths for one relative specifier. */
function readRelativeModule(target) {
  const candidates = [
    target,
    `${target}.js`,
    `${target}.mjs`,
    `${target}.cjs`,
    resolve(target, 'index.js'),
    resolve(target, 'index.mjs'),
  ];
  for (const candidate of candidates) {
    const file = readBoundedFile(candidate);
    if (file !== null) return { path: candidate, ...file };
  }
  return null;
}

/** Verify cached barrel child files still have identical mtimes. */
function childrenUnchanged(children) {
  if (!(children instanceof Map) || children.size === 0) return true;
  for (const [childPath, mtimeMs] of children.entries()) {
    try {
      const info = statSync(childPath);
      if (!info.isFile() || info.mtimeMs !== mtimeMs) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Per-cache specifier -> resolved path map kept out of caller's file cache entries. */
const RESOLVE_CACHE = new WeakMap();

/**
 * Scan one resolved module specifier for statically registered tool names,
 * caching results by resolved file path and entry/child mtimes.
 * @param {string} specifier - module specifier or path.
 * @param {string | URL | undefined} baseUrl - resolution base.
 * @param {Map<string, { mtimeMs: number, children?: Map<string, number>, tools: Set<string> }>} [cache] - in-process scan cache.
 * @returns {Set<string>} discovered tool names (fresh owned copy).
 */
export function scanModuleForTools(specifier, baseUrl, cache) {
  if (shouldSkipSpecifier(specifier)) return new Set();
  let resolveMap;
  if (cache !== undefined) {
    resolveMap = RESOLVE_CACHE.get(cache);
    if (resolveMap === undefined) {
      resolveMap = new Map();
      RESOLVE_CACHE.set(cache, resolveMap);
    }
  }
  const resolveKey = resolveMap !== undefined
    ? `${specifier}::${baseUrl instanceof URL ? baseUrl.href : String(baseUrl ?? '')}`
    : undefined;
  let filePath = resolveKey !== undefined ? resolveMap.get(resolveKey) : undefined;
  if (filePath === undefined) {
    filePath = resolveEntryFile(specifier, baseUrl);
    if (resolveKey !== undefined && filePath !== null) {
      resolveMap.set(resolveKey, filePath);
    }
  }
  if (filePath === null) return new Set();

  let stat;
  try {
    stat = statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_SCAN_BYTES) return new Set();
  } catch {
    if (resolveKey !== undefined) resolveMap.delete(resolveKey);
    return new Set();
  }

  const cached = cache?.get(filePath);
  if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && childrenUnchanged(cached.children)) {
    return new Set(cached.tools);
  }

  const file = readBoundedFile(filePath);
  if (file === null) return new Set();
  const tools = extractRegisteredToolNames(file.content);
  const children = new Map();

  if (tools.size === 0 && file.content.length <= THIN_ENTRY_MAX_BYTES) {
    const dir = dirname(filePath);
    for (const rel of relativeSpecifiers(file.content)) {
      const target = resolve(dir, rel);
      const child = readRelativeModule(target);
      if (child === null) continue;
      children.set(child.path, child.mtimeMs);
      for (const tool of extractRegisteredToolNames(child.content)) tools.add(tool);
    }
  }

  cache?.set(filePath, { mtimeMs: file.mtimeMs, children, tools });
  return new Set(tools);
}

/** Normalize a plugin specifier for display (e.g. strip `file://` if needed). */
function displayPluginName(specifier) {
  const trimmed = String(specifier ?? '').trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith('file://')) {
    try {
      return fileURLToPath(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

/**
 * Collect global and per-preset tool -> plugin mappings from the live Cordis
 * loader and `agentPresets.compositionInventory()`, using capability probing
 * so missing or changing host APIs degrade cleanly to empty maps.
 * @param {object | undefined} ctx - Cordis plugin context.
 * @param {object | undefined} agentPresets - optional `agentPresets` service.
 * @param {Map<string, { mtimeMs: number, tools: Set<string> }>} [cache] - file scan cache.
 * @returns {Promise<{ globalOwners: Map<string, string>, presetOwners: Map<string, Map<string, string>> }>}
 */
export async function collectPluginToolMap(ctx, agentPresets, cache) {
  const globalOwners = new Map();
  const presetOwners = new Map();

  // 1. Global Cordis loader entries.
  try {
    const loader = typeof ctx?.get === 'function' ? ctx.get('loader') : ctx?.loader;
    const entries = typeof loader?.entries === 'function' ? loader.entries() : undefined;
    if (entries !== undefined && typeof entries[Symbol.iterator] === 'function') {
      for (const entry of entries) {
        if (entry?.disabled === true || entry?.options?.group === true) continue;
        const specifier = entry?.options?.name;
        if (shouldSkipSpecifier(specifier)) continue;
        const baseUrl = entry?.parent?.tree?.ctx?.baseUrl ?? ctx?.baseUrl;
        const plugin = displayPluginName(specifier);
        if (plugin === null) continue;
        for (const toolName of scanModuleForTools(specifier, baseUrl, cache)) {
          if (!globalOwners.has(toolName)) globalOwners.set(toolName, plugin);
        }
      }
    }
  } catch {
    // Loader unavailable or incompatible shape: degrade gracefully.
  }

  // 2. Per-preset composed modules.
  try {
    if (typeof agentPresets?.compositionInventory === 'function') {
      const compositions = await agentPresets.compositionInventory();
      if (Array.isArray(compositions)) {
        for (const comp of compositions) {
          const presetId = typeof comp?.id === 'string'
            ? comp.id
            : (typeof comp?.presetId === 'string' ? comp.presetId : undefined);
          if (presetId === undefined) continue;
          let owners = presetOwners.get(presetId);
          if (owners === undefined) {
            owners = new Map();
            presetOwners.set(presetId, owners);
          }
          const rows = Array.isArray(comp?.rows) ? comp.rows : [];
          const rowModules = rows
            .filter(row => row?.disabled !== true)
            .map(row => row?.moduleName)
            .filter(mod => typeof mod === 'string' && mod.trim().length > 0);
          const modules = rowModules.length > 0
            ? rowModules
            : [...extractCompositionModules([comp], presetId)];
          for (const specifier of modules) {
            if (shouldSkipSpecifier(specifier)) continue;
            const plugin = displayPluginName(specifier);
            if (plugin === null) continue;
            for (const toolName of scanModuleForTools(specifier, ctx?.baseUrl, cache)) {
              if (!owners.has(toolName)) owners.set(toolName, plugin);
            }
          }
        }
      }
    }
  } catch {
    // Preset composition inventory unavailable: degrade gracefully.
  }

  return { globalOwners, presetOwners };
}

/**
 * Resolve one tool's structured origin descriptor for `/state` snapshots.
 * @param {{
 *   name: string,
 *   presetId?: string,
 *   isPresetOwn?: boolean,
 *   exempt?: boolean,
 *   presetManaged?: boolean,
 *   upstream?: boolean,
 *   stale?: boolean,
 *   pluginMap?: { globalOwners?: Map<string, string>, presetOwners?: Map<string, Map<string, string>> },
 * }} input - tool runtime classification and scanned plugin ownership maps.
 * @returns {{ kind: 'mcp' | 'plugin' | 'scope', layer: string, mcpServer: string | null, plugin: string | null }}
 */
export function resolveToolSource({
  name,
  presetId,
  isPresetOwn = false,
  exempt = false,
  presetManaged = false,
  upstream = false,
  stale = false,
  pluginMap,
}) {
  const layer = stale
    ? 'stale'
    : presetManaged
      ? 'preset-managed'
      : exempt
        ? 'agent-own'
        : upstream
          ? 'upstream'
          : isPresetOwn
            ? 'preset-own'
            : 'global';

  const mcpServer = mcpServerOf(name);
  if (mcpServer !== null) {
    return { kind: 'mcp', layer, mcpServer, plugin: null };
  }

  const presetMap = presetId !== undefined ? pluginMap?.presetOwners?.get(presetId) : undefined;
  const globalMap = pluginMap?.globalOwners;
  const preferPreset = isPresetOwn || presetManaged || exempt;
  const plugin = preferPreset
    ? (presetMap?.get(name) ?? globalMap?.get(name) ?? null)
    : (globalMap?.get(name) ?? presetMap?.get(name) ?? null);

  if (plugin !== null) {
    return { kind: 'plugin', layer, mcpServer: null, plugin };
  }
  return { kind: 'scope', layer, mcpServer: null, plugin: null };
}
