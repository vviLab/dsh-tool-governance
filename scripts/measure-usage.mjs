#!/usr/bin/env node
/**
 * Measure one session's tool-definition footprint and first-request usage.
 *
 * Usage:
 *   node scripts/measure-usage.mjs --session <session.v4.jsonl.zstd>
 *   node scripts/measure-usage.mjs --latest [--home <DSH_HOME>] [--json]
 *
 * The first request of a session is the only one whose input-token count can
 * be compared across installs: later steps also carry conversation growth.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const CATALOG_MARKER = '以下工具的完整定义未在本次会话中常驻';
const SDK_MARKER = 'declare const tools';

/** Decode concatenated zstd frames. */
function decode(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  const offsets = [];
  let index = buffer.indexOf(ZSTD_MAGIC, 0);
  while (index !== -1) {
    offsets.push(index);
    index = buffer.indexOf(ZSTD_MAGIC, index + 4);
  }
  const parts = [];
  for (let i = 0; i < offsets.length; i += 1) {
    const start = offsets[i];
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

function payloadOf(event) {
  return event?.data !== undefined && event.data !== null && typeof event.data === 'object' ? event.data : event;
}

/** Serialized definition size of one declared tool. */
function toolDefinitionChars(tool) {
  if (tool === null || typeof tool !== 'object' || typeof tool.name !== 'string') return 0;
  return JSON.stringify({ name: tool.name, description: tool.description ?? '', parameters: tool.parameters ?? {} }).length;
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
  const start = block.indexOf(CATALOG_MARKER);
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
 * Measure the PTC SDK declaration starting at `SDK_MARKER` within one text
 * block, stopping at the closing code fence or next section boundary.
 */
function measureSdkInBlock(block) {
  const start = block.indexOf(SDK_MARKER);
  if (start === -1) return null;
  const tail = block.slice(start);
  const fence = tail.indexOf('\n```');
  if (fence !== -1) return fence;
  const nextSection = tail.search(/\n\n(?:#{1,6}\s|<[a-zA-Z][\w:-]*[\s>]|以下工具的完整定义未在本次会话中常驻)/u);
  if (nextSection !== -1) return nextSection;
  return tail.trimEnd().length;
}

export function measure(events, path) {
  let carrier = 'unknown';
  let declaredTools = [];
  let firstSystemBlocks;
  let usage;
  const calls = new Map();

  for (const event of events) {
    if (event === null || typeof event !== 'object') continue;
    const data = payloadOf(event);
    if (event.type === 'request/header') {
      const tools = data?.header?.tools ?? data?.tools;
      if (Array.isArray(tools) && declaredTools.length === 0) declaredTools = tools;
    } else if (event.type === 'system/message' && firstSystemBlocks === undefined) {
      firstSystemBlocks = messageBlocks(data?.message);
    } else if (event.type === 'assistant/message' && usage === undefined) {
      usage = data?.usage;
    } else if (event.type === 'tool/call') {
      if (typeof data?.name === 'string') calls.set(data.name, (calls.get(data.name) ?? 0) + 1);
    } else if (event.type === 'tool/ptc-dispatch') {
      if (typeof data?.name === 'string') calls.set(data.name, (calls.get(data.name) ?? 0) + 1);
    }
  }

  const names = declaredTools.map(tool => tool?.name).filter(name => typeof name === 'string');
  if (names.length === 1 && names[0] === 'run_code') carrier = 'ptc';
  else if (names.length > 0) carrier = 'native';

  const blocks = firstSystemBlocks ?? [];
  let definitionChars;
  if (carrier === 'native') {
    definitionChars = declaredTools.reduce((sum, tool) => sum + toolDefinitionChars(tool), 0);
  } else if (carrier === 'ptc') {
    let sdkChars = null;
    for (const block of blocks) {
      const measured = measureSdkInBlock(block);
      if (measured !== null) {
        sdkChars = measured;
        break;
      }
    }
    definitionChars = sdkChars;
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
  };
}

/** Newest session log under a DSH home. */
async function latestLog(home) {
  const root = join(home, 'sessions');
  const files = [];
  let workspaces;
  try {
    workspaces = await readdir(root, { withFileTypes: true });
  } catch {
    return undefined;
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
        files.push({ path, mtimeMs: (await stat(path)).mtimeMs });
      } catch {
        // No v4 log.
      }
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files[0]?.path;
}

export function parseArgs(argv) {
  const out = { home: process.env.DSH_HOME ?? join(homedir(), '.dsh'), json: false };
  const takeValue = (flag, index) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('-')) throw new Error(`missing value for ${flag}`);
    return value;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') out.json = true;
    else if (arg === '--latest') out.latest = true;
    else if (arg === '--session') { out.session = takeValue('--session', i); i += 1; }
    else if (arg.startsWith('--session=')) {
      const value = arg.slice('--session='.length);
      if (value.length === 0) throw new Error('missing value for --session');
      out.session = value;
    } else if (arg === '--home') { out.home = takeValue('--home', i); i += 1; }
    else if (arg.startsWith('--home=')) {
      const value = arg.slice('--home='.length);
      if (value.length === 0) throw new Error('missing value for --home');
      out.home = value;
    } else if (arg === '--help' || arg === '-h') out.help = true;
    else throw new Error(`unknown argument ${arg}`);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('usage: measure-usage.mjs (--session <path> | --latest) [--home <DSH_HOME>] [--json]');
    return;
  }
  const path = args.session ?? (args.latest ? await latestLog(args.home) : undefined);
  if (path === undefined) {
    console.error('no session log found; pass --session <path>');
    process.exitCode = 2;
    return;
  }
  const buffer = await readFile(path);
  const events = decode(buffer)
    .split('\n')
    .filter(line => line.length > 0)
    .flatMap(line => {
      try {
        const value = JSON.parse(line);
        return value !== null && typeof value === 'object' ? [value] : [];
      } catch {
        return [];
      }
    });
  const result = measure(events, path);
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
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`measure-usage failed: ${error?.message ?? error}`);
    process.exitCode = 1;
  });
}
