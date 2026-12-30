#!/usr/bin/env node
/**
 * Measure one session's tool-definition footprint and first-request usage.
 *
 * Usage:
 *   node scripts/measure-usage.mjs --session <session.v4.jsonl.zstd>
 *   node scripts/measure-usage.mjs --latest [--home <DSH_HOME>] [--profile <name>] [--preset <id>] [--baseline <path>] [--json]
 *
 * The first request of a session is the only one whose input-token count can
 * be compared across installs: later steps also carry conversation growth.
 */
import { realpathSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeZstdFramesDetailed, MAX_SESSION_LOG_BYTES, parseEventLines } from '../src/core/sessions.js';
import { policyPath, readPolicy, setOwn } from '../src/core/config.js';
import { hashSourceDescription, isValidSourceHash, normalizeDescription, readSlimDescriptions, slimPath } from '../src/core/slim.js';

const CATALOG_HEADING_RE = /(?:^|\n)(## (?:按需加载工具目录|On-Demand Tool Catalog))(?:\n|$)/u;
const CATALOG_MARKERS = [
  '以下工具的完整定义未在本次会话中常驻',
  'The full definitions of the following tools are not resident in this session',
];
const SDK_MARKER = 'declare const tools';
const LOADER_TOOL = 'tg_load_tools';
const UNKNOWN_TOOL_RE = /\bUNKNOWN_TOOL\b|unknown\s+tool|tool\s+["'`]?[^"'`\s]+["'`]?\s+(?:not found|is not registered|does not exist)|未注册的工具|工具[^，。；\n]{0,32}未注册|未知工具/iu;

function payloadOf(event) {
  return event?.data !== undefined && event.data !== null && typeof event.data === 'object' ? event.data : event;
}

function sessionPresetFromEvent(event, data) {
  for (const raw of [event?.agentPreset, data?.agentPreset]) {
    if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
  }
  return undefined;
}

function parseArguments(raw) {
  if (raw !== null && typeof raw === 'object') return raw;
  if (typeof raw !== 'string' || raw.trim().length === 0) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function parseLoaderBody(message) {
  if (message !== null && typeof message === 'object' && typeof message.ok === 'boolean') return message;
  const blocks = Array.isArray(message?.content) ? message.content : [];
  for (const block of blocks) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    try {
      const parsed = JSON.parse(block.text);
      if (parsed !== null && typeof parsed === 'object' && typeof parsed.ok === 'boolean') return parsed;
    } catch {
      continue;
    }
  }
  return undefined;
}

function extractText(source) {
  if (typeof source === 'string') return source;
  if (source === null || typeof source !== 'object') return '';
  const parts = [];
  if (typeof source.error === 'string') parts.push(source.error);
  else if (typeof source.error?.message === 'string') parts.push(source.error.message);
  if (typeof source.code === 'string') parts.push(source.code);
  if (typeof source.error?.code === 'string') parts.push(source.error.code);
  if (typeof source.content === 'string') parts.push(source.content);
  else if (Array.isArray(source.content)) {
    for (const block of source.content) {
      if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    }
  }
  if (typeof source.result === 'string') parts.push(source.result);
  else if (source.result !== null && typeof source.result === 'object') {
    const nested = extractText(source.result);
    if (nested.length > 0) parts.push(nested);
  }
  return parts.join('\n');
}

/** Serialized definition size of one declared tool; 0 for a definition JSON cannot serialize. */
export function toolDefinitionChars(tool) {
  if (tool === null || typeof tool !== 'object' || typeof tool.name !== 'string') return 0;
  try {
    return JSON.stringify({ name: tool.name, description: tool.description ?? '', parameters: tool.parameters ?? {} }).length;
  } catch {
    // A circular `parameters` object or a BigInt in the definition must not
    // abort the whole measurement; this tool counts as 0 chars.
    return 0;
  }
}

/** Individual text blocks of a message content field. */
function messageBlocks(message) {
  if (typeof message?.content === 'string') return [message.content];
  if (!Array.isArray(message?.content)) return [];
  return message.content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text);
}

/**
 * Measure the catalog section starting at `CATALOG_MARKER` within one text
 * block, stopping before any subsequent section (e.g. `tools:sdk` or another
 * markdown/XML block) instead of reading to the end of the prompt.
 */
function measureCatalogInBlock(block) {
  const headingMatch = CATALOG_HEADING_RE.exec(block);
  let start = headingMatch !== null
    ? headingMatch.index + (headingMatch[0].startsWith('\n') ? 1 : 0)
    : -1;
  if (start === -1) {
    for (const marker of CATALOG_MARKERS) {
      const idx = block.indexOf(marker);
      if (idx !== -1) {
        start = idx;
        break;
      }
    }
  }
  if (start === -1) return null;
  const tail = block.slice(start);
  const lines = tail.split('\n');
  let sawBullet = false;
  let endLines = lines.length;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('- ')) {
      sawBullet = true;
      continue;
    }
    if (sawBullet && line.trim() === '') {
      endLines = i;
      break;
    }
    if (i > 0 && (line.includes(SDK_MARKER) || /^#{1,6}\s|^<[a-zA-Z][\w:-]*[\s>]|^```/.test(line))) {
      endLines = i;
      break;
    }
  }
  return lines.slice(0, endLines).join('\n').trimEnd().length;
}

/**
 * Extract the PTC SDK declaration starting at `SDK_MARKER` within one text
 * block, stopping at the closing code fence or next section boundary.
 */
function extractSdkInBlock(block) {
  const start = block.indexOf(SDK_MARKER);
  if (start === -1) return null;
  const tail = block.slice(start);
  const fence = tail.indexOf('\n```');
  if (fence !== -1) return tail.slice(0, fence);
  const nextSection = tail.search(/\n\n(?:#{1,6}\s|<[a-zA-Z][\w:-]*[\s>]|以下工具的完整定义未在本次会话中常驻|The full definitions of the following tools are not resident in this session)/u);
  if (nextSection !== -1) return tail.slice(0, nextSection);
  return tail.trimEnd();
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sdkDeclaresToolWithSlim(sdkText, normalizedSdk, toolName, slimText) {
  if (typeof sdkText !== 'string' || sdkText.length === 0) return false;
  const escaped = escapeRegExp(toolName);
  const declRe = new RegExp(`(?:^|[^\\w$])(?:"${escaped}"|'${escaped}'|${escaped})\\s*\\(`, 'm');
  if (!declRe.test(sdkText)) return false;
  return normalizedSdk.includes(slimText);
}

export function measure(events, path, options = {}) {
  let carrier = 'unknown';
  let declaredTools = [];
  let firstSystemBlocks;
  let sessionPreset;
  let usage;
  const calls = new Map();
  const loaderCallIds = new Set();
  let loadCalls = 0;
  let clusterLoadCalls = 0;
  const loadedToolSet = new Set();
  let rejectedCount = 0;
  let unknownToolErrors = 0;

  const inspectLoaderBody = body => {
    if (body === undefined) return;
    if (Array.isArray(body.loaded)) {
      for (const name of body.loaded) {
        if (typeof name === 'string' && name.length > 0) loadedToolSet.add(name);
      }
    }
    if (Array.isArray(body.rejected)) rejectedCount += body.rejected.length;
  };

  for (const event of events) {
    if (event === null || typeof event !== 'object') continue;
    const data = payloadOf(event);
    if (event.type === 'session' && sessionPreset === undefined) {
      sessionPreset = sessionPresetFromEvent(event, data);
    } else if (event.type === 'request/header') {
      const tools = data?.header?.tools ?? data?.tools;
      if (Array.isArray(tools) && declaredTools.length === 0) declaredTools = tools;
    } else if (event.type === 'system/message' && firstSystemBlocks === undefined) {
      firstSystemBlocks = messageBlocks(data?.message);
    } else if (event.type === 'assistant/message' && usage === undefined) {
      usage = data?.usage;
    } else if (event.type === 'tool/call') {
      if (typeof data?.name === 'string') {
        calls.set(data.name, (calls.get(data.name) ?? 0) + 1);
        if (data.name === LOADER_TOOL) {
          loadCalls += 1;
          if (typeof data.callId === 'string') loaderCallIds.add(data.callId);
          const args = parseArguments(data.arguments);
          if (Array.isArray(args?.clusters) && args.clusters.length > 0) clusterLoadCalls += 1;
        }
      }
    } else if (event.type === 'tool/result') {
      const msg = data?.message ?? data;
      const callId = msg?.source?.callId ?? data?.callId;
      const isLoader = typeof callId === 'string' && loaderCallIds.has(callId);
      if (isLoader) {
        if (msg?.isError !== true) inspectLoaderBody(parseLoaderBody(msg));
      } else if (msg?.isError === true || data?.isError === true) {
        const text = msg === data
          ? extractText(msg)
          : [extractText(msg), extractText(data)].filter(Boolean).join('\n');
        if (UNKNOWN_TOOL_RE.test(text)) unknownToolErrors += 1;
      }
    } else if (event.type === 'tool/ptc-dispatch') {
      if (typeof data?.name === 'string') {
        calls.set(data.name, (calls.get(data.name) ?? 0) + 1);
        if (data.name === LOADER_TOOL) {
          loadCalls += 1;
          const args = parseArguments(data.arguments);
          if (Array.isArray(args?.clusters) && args.clusters.length > 0) clusterLoadCalls += 1;
          if (data.isError !== true) {
            const message = data.content !== undefined ? data : data.result;
            inspectLoaderBody(parseLoaderBody(message));
          }
        } else if (data.isError === true) {
          const text = extractText(data);
          if (UNKNOWN_TOOL_RE.test(text)) unknownToolErrors += 1;
        }
      }
    }
  }

  const names = declaredTools.map(tool => tool?.name).filter(name => typeof name === 'string');
  if (names.length === 1 && names[0] === 'run_code') carrier = 'ptc';
  else if (names.length > 0) carrier = 'native';

  const blocks = firstSystemBlocks ?? [];
  let definitionChars;
  let sdkText = null;
  if (carrier === 'native') {
    definitionChars = declaredTools.reduce((sum, tool) => sum + toolDefinitionChars(tool), 0);
  } else if (carrier === 'ptc') {
    for (const block of blocks) {
      const extracted = extractSdkInBlock(block);
      if (extracted !== null) {
        sdkText = extracted;
        break;
      }
    }
    definitionChars = sdkText === null ? null : sdkText.length;
  } else {
    definitionChars = null;
  }

  let catalogChars = 0;
  for (const block of blocks) {
    const measured = measureCatalogInBlock(block);
    if (measured !== null) {
      catalogChars = measured;
      break;
    }
  }

  const slimResident = {
    configuredCount: 0,
    activeCount: 0,
    staleCount: 0,
    savedDescChars: 0,
  };
  const policyPresets = options?.policy?.presets;
  const slimEntries = options?.slim?.entries;
  const effectivePreset = (typeof options?.preset === 'string' && options.preset.trim().length > 0)
    ? options.preset.trim()
    : sessionPreset;
  if (policyPresets && typeof policyPresets === 'object') {
    const configuredSlim = new Set();
    for (const [presetId, presetCfg] of Object.entries(policyPresets)) {
      if (effectivePreset !== undefined && presetId !== effectivePreset) continue;
      if (presetCfg?.mode !== 'governance' || !presetCfg.tools || typeof presetCfg.tools !== 'object') continue;
      for (const [toolName, toolState] of Object.entries(presetCfg.tools)) {
        if (toolState === 'slim') configuredSlim.add(toolName);
      }
    }
    slimResident.configuredCount = configuredSlim.size;
    const declaredByName = new Map(declaredTools.filter(t => typeof t?.name === 'string').map(t => [t.name, t]));
    const origDescs = options?.originalDescriptions ?? {};
    const normalizedSdk = sdkText !== null
      ? normalizeDescription(sdkText.replace(/^\s*\*\s?/gm, ''))
      : '';
    for (const toolName of configuredSlim) {
      const entry = slimEntries && Object.hasOwn(slimEntries, toolName) ? slimEntries[toolName] : undefined;
      const slimText = normalizeDescription(entry?.description ?? '');
      const declared = declaredByName.get(toolName);
      if (slimText.length === 0) {
        slimResident.staleCount += 1;
        continue;
      }
      if (carrier === 'native') {
        if (declared !== undefined && normalizeDescription(declared.description ?? '') === slimText) {
          slimResident.activeCount += 1;
          const origDesc = typeof origDescs[toolName] === 'string' ? origDescs[toolName] : '';
          if (origDesc.length > 0) {
            slimResident.savedDescChars += Math.max(0, Array.from(origDesc).length - Array.from(slimText).length);
          }
        } else {
          slimResident.staleCount += 1;
        }
      } else if (carrier === 'ptc') {
        if (sdkDeclaresToolWithSlim(sdkText, normalizedSdk, toolName, slimText)) {
          slimResident.activeCount += 1;
          const origDesc = typeof origDescs[toolName] === 'string' ? origDescs[toolName] : '';
          if (origDesc.length > 0) {
            slimResident.savedDescChars += Math.max(0, Array.from(origDesc).length - Array.from(slimText).length);
          }
        } else {
          slimResident.staleCount += 1;
        }
      }
      // For `carrier === 'unknown'` no declared tool list or SDK was observed,
      // so do not fabricate active/saved counts.
    }
  }

  return {
    session: path,
    carrier,
    toolCount: carrier === 'native' ? names.length : null,
    definitionChars,
    catalogChars,
    firstInputTokens: typeof usage?.inputTokens === 'number' ? usage.inputTokens : null,
    firstCacheReadTokens: typeof usage?.cacheReadTokens === 'number' ? usage.cacheReadTokens : null,
    firstTotalTokens: typeof usage?.totalTokens === 'number' ? usage.totalTokens : null,
    toolCalls: Object.fromEntries([...calls.entries()].sort((a, b) => b[1] - a[1])),
    governanceQuality: {
      loadCalls,
      clusterLoadCalls,
      loadedTools: loadedToolSet.size,
      rejectedCount,
      unknownToolErrors,
    },
    slimResident,
  };
}

/** Session logs under a DSH home, newest first. */
async function listSessionLogs(home) {
  const root = join(home, 'sessions');
  const files = [];
  let workspaces;
  try {
    workspaces = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue;
    let sessions;
    try {
      sessions = await readdir(join(root, workspace.name), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const session of sessions) {
      if (!session.isDirectory()) continue;
      const path = join(root, workspace.name, session.name, 'session.v4.jsonl.zstd');
      try {
        const info = await stat(path);
        files.push({ path, mtimeMs: info.mtimeMs, size: info.size });
      } catch {
        // No v4 log.
      }
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files;
}

/** Read and parse a zstd-compressed v4 session log, enforcing size and decode integrity. */
export async function readSessionEvents(path) {
  const info = await stat(path);
  if (!info.isFile()) {
    throw new Error(`session log is not a regular file: ${path}`);
  }
  if (info.size > MAX_SESSION_LOG_BYTES) {
    throw new Error(`session log exceeds ${MAX_SESSION_LOG_BYTES} bytes (${info.size}): ${path}`);
  }
  const buffer = await readFile(path);
  if (buffer.length > MAX_SESSION_LOG_BYTES) {
    throw new Error(`session log exceeds ${MAX_SESSION_LOG_BYTES} bytes (${buffer.length}): ${path}`);
  }
  if (buffer.length === 0) return [];
  const decoded = decodeZstdFramesDetailed(buffer);
  if (!decoded.ok || decoded.truncated) {
    throw new Error(`failed to decode zstd session log: ${path}`);
  }
  return parseEventLines(decoded.text);
}

/** Extract `agentPreset` from a parsed session event list, when present. */
export function extractSessionPreset(events) {
  for (const event of events) {
    if (event === null || typeof event !== 'object' || event.type !== 'session') continue;
    const found = sessionPresetFromEvent(event, payloadOf(event));
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Resolve original (un-slimmed) tool descriptions for configured slim entries
 * by checking an explicit baseline session first, then scanning recent session
 * logs under `home` for exact `sourceHash` matches.
 */
export async function findOriginalDescriptions({
  home,
  policy,
  slim,
  preset,
  baselineEvents,
  excludePath,
  sessionLogs,
  maxScanFiles = 60,
} = {}) {
  const result = {};
  const policyPresets = policy?.presets;
  const slimEntries = slim?.entries;
  if (!policyPresets || typeof policyPresets !== 'object' || !slimEntries || typeof slimEntries !== 'object') {
    return result;
  }
  const normalizedPreset = typeof preset === 'string' && preset.trim().length > 0 ? preset.trim() : undefined;
  const neededHashes = new Map();
  const slimTexts = new Map();
  for (const [presetId, presetCfg] of Object.entries(policyPresets)) {
    if (normalizedPreset !== undefined && presetId !== normalizedPreset) continue;
    if (presetCfg?.mode !== 'governance' || !presetCfg.tools || typeof presetCfg.tools !== 'object') continue;
    for (const [toolName, toolState] of Object.entries(presetCfg.tools)) {
      if (toolState !== 'slim') continue;
      const entry = Object.hasOwn(slimEntries, toolName) ? slimEntries[toolName] : undefined;
      const slimText = normalizeDescription(entry?.description ?? '');
      if (slimText.length === 0) continue;
      slimTexts.set(toolName, slimText);
      if (isValidSourceHash(entry?.sourceHash)) neededHashes.set(toolName, entry.sourceHash);
    }
  }
  if (slimTexts.size === 0) return result;

  const collectFromEvents = (events, allowUnverifiedFallback) => {
    for (const event of events) {
      if (event === null || typeof event !== 'object' || event.type !== 'request/header') continue;
      const data = payloadOf(event);
      const tools = data?.header?.tools ?? data?.tools;
      if (!Array.isArray(tools)) continue;
      for (const tool of tools) {
        const name = tool?.name;
        const desc = tool?.description;
        if (typeof name !== 'string' || typeof desc !== 'string' || desc.length === 0) continue;
        if (Object.hasOwn(result, name)) continue;
        const expectedHash = neededHashes.get(name);
        if (expectedHash !== undefined && hashSourceDescription(desc) === expectedHash) {
          setOwn(result, name, desc);
          neededHashes.delete(name);
        } else if (allowUnverifiedFallback && slimTexts.has(name) && normalizeDescription(desc) !== slimTexts.get(name)) {
          setOwn(result, name, desc);
          neededHashes.delete(name);
        }
      }
      if (neededHashes.size === 0 && !allowUnverifiedFallback) return;
    }
  };

  if (Array.isArray(baselineEvents)) {
    collectFromEvents(baselineEvents, true);
  }
  if (neededHashes.size === 0 || typeof home !== 'string' || home.length === 0) return result;

  const excluded = typeof excludePath === 'string' && excludePath.length > 0 ? resolve(excludePath) : undefined;
  const logs = Array.isArray(sessionLogs) ? sessionLogs : await listSessionLogs(home);
  let scanned = 0;
  for (const log of logs) {
    if (neededHashes.size === 0 || scanned >= maxScanFiles) break;
    if (excluded !== undefined && resolve(log.path) === excluded) continue;
    if (typeof log.size === 'number' && log.size > MAX_SESSION_LOG_BYTES) continue;
    scanned += 1;
    let events;
    try {
      events = await readSessionEvents(log.path);
    } catch {
      continue;
    }
    collectFromEvents(events, false);
  }
  return result;
}

export function parseArgs(argv) {
  const out = { home: process.env.DSH_HOME ?? join(homedir(), '.dsh'), json: false };
  const takeValue = (flag, index) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('-')) throw new Error(`missing value for ${flag}`);
    return value;
  };
  // The `=` spellings enforce the same "value is not the next flag" rule as
  // the spaced form; they used to accept `--session=--json` as a file name.
  const takeEquals = (arg, prefix) => {
    const value = arg.slice(prefix.length);
    if (value.length === 0 || value.startsWith('-')) throw new Error(`missing value for ${prefix.slice(0, -1)}`);
    return value;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      if (i + 1 < argv.length) throw new Error(`unknown argument ${argv[i + 1]}`);
      break;
    }
    if (arg === '--json') out.json = true;
    else if (arg === '--latest') out.latest = true;
    else if (arg === '--session') { out.session = takeValue('--session', i); i += 1; }
    else if (arg.startsWith('--session=')) out.session = takeEquals(arg, '--session=');
    else if (arg === '--home') { out.home = takeValue('--home', i); i += 1; }
    else if (arg.startsWith('--home=')) out.home = takeEquals(arg, '--home=');
    else if (arg === '--profile') { out.profile = takeValue('--profile', i); i += 1; }
    else if (arg.startsWith('--profile=')) out.profile = takeEquals(arg, '--profile=');
    else if (arg === '--preset') { out.preset = takeValue('--preset', i); i += 1; }
    else if (arg.startsWith('--preset=')) out.preset = takeEquals(arg, '--preset=');
    else if (arg === '--baseline') { out.baseline = takeValue('--baseline', i); i += 1; }
    else if (arg.startsWith('--baseline=')) out.baseline = takeEquals(arg, '--baseline=');
    else if (arg === '--help' || arg === '-h') out.help = true;
    else throw new Error(`unknown argument ${arg}`);
  }
  if (out.session !== undefined && out.latest === true) {
    throw new Error('cannot combine --session and --latest');
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('usage: measure-usage.mjs (--session <path> | --latest) [--home <DSH_HOME>] [--profile <name>] [--preset <id>] [--baseline <path>] [--json]');
    return;
  }
  const cachedLogs = args.session === undefined && args.latest ? await listSessionLogs(args.home) : undefined;
  const path = args.session ?? cachedLogs?.[0]?.path;
  if (path === undefined) {
    console.error('no session log found; pass --session <path> or --latest');
    process.exitCode = 2;
    return;
  }
  const events = await readSessionEvents(path);
  const policyRes = readPolicy(policyPath(undefined, args.profile, args.home));
  const slimRes = readSlimDescriptions(slimPath(undefined, args.profile, args.home));
  const policy = policyRes.exists && !policyRes.corrupt ? policyRes.policy : undefined;
  const slim = slimRes.exists && !slimRes.corrupt ? slimRes : undefined;
  const presetArg = typeof args.preset === 'string' && args.preset.trim().length > 0 ? args.preset.trim() : undefined;
  const effectivePreset = presetArg ?? extractSessionPreset(events);
  const baselineEvents = args.baseline ? await readSessionEvents(args.baseline) : undefined;
  const originalDescriptions = await findOriginalDescriptions({
    home: args.home,
    policy,
    slim,
    preset: effectivePreset,
    baselineEvents,
    excludePath: path,
    sessionLogs: cachedLogs,
  });
  const result = measure(events, path, {
    policy,
    slim,
    preset: effectivePreset,
    originalDescriptions,
  });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`session           ${result.session}`);
  console.log(`carrier           ${result.carrier}`);
  console.log(`tools declared    ${result.toolCount ?? 'n/a'}`);
  console.log(`definition chars  ${result.definitionChars ?? 'n/a'}`);
  console.log(`catalog chars     ${result.catalogChars}`);
  console.log(`first input tok   ${result.firstInputTokens ?? 'n/a'}`);
  console.log(`first cache read  ${result.firstCacheReadTokens ?? 'n/a'}`);
  console.log(`first total tok   ${result.firstTotalTokens ?? 'n/a'}`);
  console.log(`tool calls        ${JSON.stringify(result.toolCalls)}`);
  const q = result.governanceQuality;
  console.log(`gov quality       loads=${q.loadCalls} clusters=${q.clusterLoadCalls} loaded=${q.loadedTools} rejected=${q.rejectedCount} unknownErr=${q.unknownToolErrors}`);
  const sr = result.slimResident;
  console.log(`slim resident     configured=${sr.configuredCount} active=${sr.activeCount} stale=${sr.staleCount} savedDescChars=${sr.savedDescChars}`);
}

function isCliEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isCliEntry()) {
  main().catch(error => {
    console.error(`measure-usage failed: ${error?.message ?? error}`);
    process.exitCode = 1;
  });
}
