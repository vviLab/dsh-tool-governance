/**
 * Pure policy computations: which tools to deny, which to advertise, and how
 * one `tg_load_tools` batch expands.
 * @module tool-governance/core/policy
 */
import { RESERVED_TOOL, LOADER_TOOL } from './config.js';

/** Known third-party global loader tools that must not be folded/disabled to prevent self-lockout. */
export const CONFLICT_LOADERS = Object.freeze(['tool_activate', 'load_tools']);
const CONFLICT_LOADER_SET = new Set(CONFLICT_LOADERS);
/** Per-server MCP on-demand loader tool introduced in DSH 0.3.0 (`McpToolLoader`). */
const MCP_LOADER_PATTERN = /^mcp__(?:(?!__).)+__load_tools$/;

/**
 * Whether a tool name is a host/third-party loader tool that must stay exempt
 * from folding, slimming, and disabling to avoid nested loading or self-lockout.
 * @param {unknown} name - candidate tool name.
 * @returns {boolean} true for global conflict loaders and per-server MCP loaders.
 */
export function isConflictLoader(name) {
  return typeof name === 'string' && (CONFLICT_LOADER_SET.has(name) || MCP_LOADER_PATTERN.test(name));
}

/** Loader batch ceiling from the catalog contract (docs/spec.md A05 / F05). */
export const MAX_LOAD_BATCH = 20;

/** Maximum number of tool names returned in `available` on a rejected load. */
export const MAX_AVAILABLE_HINT = 30;

/**
 * Longest tool or cluster name the loader evaluates. A longer value cannot be
 * a real identifier, and comparing it against every candidate costs
 * O(|query| x |candidate|) code points; refusing it up front bounds that work.
 */
export const MAX_NAME_LENGTH = 128;

/**
 * Whether an Agent is a subagent (not the main conversation).
 * @param {{ session?: { header?: object } }} agent - Agent handle.
 * @returns {boolean} true for delegated sessions.
 */
export function isSubagent(agent) {
  const header = agent?.session?.header;
  if (header === undefined) return false;
  if (header.origin !== undefined) return header.origin === 'subagent';
  return (header.delegationDepth ?? 0) > 0;
}

/**
 * Whether an Agent is a forked (seeded) child of a conversation.
 *
 * `subagent_fork` seeds the child with the parent's completed-turn prefix, so
 * the child can share the parent's governed tool table. Independent `spawn`
 * children start empty and keep the preset's full set under `fork-only`.
 * @param {{ session?: { header?: { isSeeded?: boolean } } }} agent - Agent handle.
 * @returns {boolean} true only for a subagent with `header.isSeeded === true`.
 */
export function isForkedSubagent(agent) {
  if (!isSubagent(agent)) return false;
  return agent?.session?.header?.isSeeded === true;
}

/**
 * Whether `governance` applies to one Agent under the configured scope.
 *
 * The main session is always governed. Subagents follow `subagents`:
 * `fork-only` (default) covers only seeded `subagent_fork` children, and
 * `all` covers every delegated session.
 * `preset-only` does not consult this function: it always isolates both.
 * @param {object} agent - Agent handle.
 * @param {'fork-only' | 'all'} [subagents] - configured scope.
 * @returns {boolean} true when this Agent must be masked.
 */
export function shouldGovernAgent(agent, subagents = 'fork-only') {
  if (!isSubagent(agent)) return true;
  if (subagents === 'all') return true;
  return isForkedSubagent(agent);
}

/**
 * Compute the governance deny set.
 * @param {object} input - configuration and live facts.
 * @param {Record<string,string>} input.tools - sparse configured states.
 * @param {Set<string>} input.existing - names currently registered (unscoped view).
 * @param {Set<string>} input.upstreamHidden - names hidden by an upstream disclosure source for this Agent.
 * @param {boolean} input.presetViewReliable - false when the preset view collapses to the PTC entry.
 * @param {Set<string>} input.loaded - tools already unlocked for this Agent.
 * @param {Set<string>} [input.pinned] - tools the Agent's last request header already carried while
 *   configured `deferred`. Header presence proves exposure, not an unlock, so these are never added
 *   to `loaded`; they stay out of `deny` so the mask cannot drop a tool mid-session (prompt-cache
 *   safety). Omitted means "nothing pinned".
 * @returns {{ deny: Set<string>, deferred: string[], disabled: string[], stale: string[], upstream: string[] }}
 */
export function governanceSets({ tools, existing, upstreamHidden, presetViewReliable, loaded, pinned }) {
  const deny = new Set();
  const slim = [];
  const deferred = [];
  const disabled = [];
  const stale = [];
  const upstream = [];
  for (const [name, state] of Object.entries(tools)) {
    if (!existing.has(name)) {
      stale.push(name);
      continue;
    }
    if (name === RESERVED_TOOL || name === LOADER_TOOL || isConflictLoader(name)) continue;
    const upstreamHiddenBySource = presetViewReliable && upstreamHidden.has(name);
    if (state === 'disabled') {
      deny.add(name);
      disabled.push(name);
      continue;
    }
    if (state === 'slim') {
      if (upstreamHiddenBySource) {
        upstream.push(name);
        continue;
      }
      slim.push(name);
      continue;
    }
    if (state !== 'deferred') continue;
    if (upstreamHiddenBySource) {
      upstream.push(name);
      continue;
    }
    if (!loaded.has(name) && pinned?.has(name) !== true) deny.add(name);
    deferred.push(name);
  }
  return { deny, slim: slim.sort(), deferred: deferred.sort(), disabled: disabled.sort(), stale: stale.sort(), upstream: upstream.sort() };
}

/**
 * `preset-only` deny set: every global tool that the preset does not provide
 * and the user did not keep.
 * @param {object} input - facts.
 * @param {Set<string>} input.globalNames - unscoped registered tool names.
 * @param {Set<string>} input.presetOwn - names visible in the preset scope, excluding global-only.
 * @param {string[]} input.keep - exact names kept.
 * @param {string[]} input.keepPrefixes - prefixes kept.
 * @param {Iterable<string>} [input.exempt] - names `restrict()` cannot hide (Agent own-layer registrations); they are never denied and never counted as kept by policy.
 * @returns {{ deny: Set<string>, kept: string[] }}
 */
export function presetOnlySets({ globalNames, presetOwn, keep, keepPrefixes, exempt }) {
  const kept = [];
  const deny = new Set();
  const untouchable = new Set(exempt ?? []);
  for (const name of globalNames) {
    if (name === RESERVED_TOOL || name === LOADER_TOOL) continue;
    if (untouchable.has(name)) continue;
    if (presetOwn.has(name) || keep.includes(name) || keepPrefixes.some(prefix => name.startsWith(prefix))) {
      kept.push(name);
      continue;
    }
    deny.add(name);
  }
  return { deny, kept: kept.sort() };
}

/** Sentence terminators that need no trailing whitespace (CJK and full-width forms). */
const CJK_SENTENCE_END = new Set(['。', '．', '！', '？', '；']);
/** Sentence terminators that only count when followed by whitespace or the end of the text. */
const ASCII_SENTENCE_END = new Set(['.', '!', '?', ';']);
/** Truncation fallbacks, ordered by nothing: any of them may end a clause. */
const CLAUSE_END = new Set([' ', '，', ',', '、', '：', ':', '；', ';']);
/** Trailing characters stripped from a truncated summary so the ellipsis follows a word. */
const TRAILING_NOISE = /[\s，,、：:；;]+$/u;
/** Latin function words that must not sit right before the ellipsis. */
const TRAILING_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'because', 'been', 'but', 'by', 'for', 'from',
  'if', 'in', 'into', 'is', 'of', 'on', 'or', 'so', 'than', 'that', 'the', 'then', 'these',
  'this', 'those', 'to', 'when', 'which', 'while', 'with', 'without',
]);

/**
 * Budget cost of text: one unit per Unicode code point. This matches the
 * character cap applied to hand-written and model-drafted overrides.
 * @param {string} text - candidate text.
 * @returns {number} length in code points.
 */
function costOf(text) {
  return [...text].length;
}

/** Index just past the first sentence end, or -1 when the text has none. */
function firstSentenceEnd(text) {
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (CJK_SENTENCE_END.has(char)) return i + 1;
    if (ASCII_SENTENCE_END.has(char) && (i + 1 === text.length || /\s/u.test(text[i + 1]))) return i + 1;
  }
  return -1;
}

/** Index of the last clause boundary whose prefix fits the budget, or 0 when none does. */
function lastClauseCut(text, max) {
  let cut = 0;
  let cost = 0;
  let index = 0;
  for (const char of text) {
    if (cost + 1 > max) break;
    index += char.length;
    cost += 1;
    if (cost > 1 && CLAUSE_END.has(char)) cut = index;
  }
  return cut;
}

/** Cut a prefix back to its last balanced point, dropping a dangling opener. */
function trimToBalanced(text) {
  const openers = { '(': ')', '（': '）', '[': ']', '【': '】' };
  const closers = new Set([')', '）', ']', '】']);
  let out = text;
  for (let guard = 0; guard < 4; guard += 1) {
    const stack = [];
    let closed = false;
    for (let i = 0; i < out.length; i += 1) {
      const char = out[i];
      if (Object.hasOwn(openers, char)) stack.push({ index: i, closer: openers[char] });
      else if (closers.has(char)) {
        // A closer must match the innermost opener; `(]` is not balanced.
        const top = stack[stack.length - 1];
        if (top === undefined || top.closer !== char) {
          out = out.slice(0, i).replace(TRAILING_NOISE, '');
          closed = true;
          break;
        }
        stack.pop();
      }
    }
    if (closed) continue;
    if (stack.length === 0) return out;
    out = out.slice(0, stack[0].index).replace(TRAILING_NOISE, '');
  }
  return out;
}

/**
 * Drop trailing Latin function words so a truncated summary does not end on
 * "and" or "the" — the space fallback otherwise stops one word too late.
 * @param {string} text - candidate summary head.
 * @returns {string} head without trailing stopwords.
 */
function trimTrailingStopwords(text) {
  let out = text;
  for (let guard = 0; guard < 3; guard += 1) {
    const match = /(?:^|\s)([A-Za-z]+)$/u.exec(out);
    if (match === null || !TRAILING_STOPWORDS.has(match[1].toLowerCase())) return out;
    if (match.index === 0) return '';
    out = out.slice(0, match.index).replace(TRAILING_NOISE, '');
  }
  return out;
}

/**
 * One-line summary of a tool description for the static catalog.
 *
 * The first sentence wins when it fits the budget; otherwise the text is cut at
 * the last clause or word boundary that fits, never mid-token. A description
 * with no boundary inside the budget yields an empty summary so the catalog
 * prints the bare tool name — a half word costs prompt budget without telling
 * the model anything.
 * @param {string | undefined} description - tool description.
 * @param {number} max - budget in characters (Unicode code points).
 * @returns {string} one-line summary, or '' when no boundary fits.
 */
export function summarize(description, max = 120) {
  if (typeof description !== 'string') return '';
  const flat = description.replace(/\s+/gu, ' ').trim();
  if (flat.length === 0) return '';

  const first = firstSentenceEnd(flat);
  if (first > 0 && costOf(flat.slice(0, first)) <= max) {
    return trimToBalanced(flat.slice(0, first)).trim();
  }

  // A description without a sentence terminator is still one sentence: return
  // it whole while it fits rather than cutting at the last word boundary.
  if (costOf(flat) <= max) return flat;

  const cut = lastClauseCut(flat, max);
  if (cut <= 0) return '';
  const head = trimTrailingStopwords(trimToBalanced(flat.slice(0, cut)).replace(TRAILING_NOISE, ''));
  return head.length === 0 ? '' : `${head}…`;
}

/**
 * Curated summary for one tool: a local override wins outright, then the
 * shipped table guarded by the description opening it was written against.
 * A prefix mismatch means the tool was re-described, so the entry is dropped
 * and the deterministic rule takes over.
 * @param {string} name - tool name.
 * @param {string | undefined} description - current tool description.
 * @param {ReadonlyArray<{ name: string, prefix: string, summary: string }>} entries - shipped table.
 * @param {Record<string,string> | undefined} local - per-tool overrides written from the panel.
 * @returns {string} curated summary, or the deterministic fallback.
 */
export function summaryFor(name, description, entries, local) {
  const override = local?.[name];
  if (typeof override === 'string' && override.length > 0) return override;
  const text = typeof description === 'string' ? description.replace(/\s+/gu, ' ').trim() : '';
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry?.name !== name) continue;
    if (typeof entry.prefix !== 'string' || typeof entry.summary !== 'string') continue;
    if (entry.prefix.length === 0 || entry.summary.length === 0) continue;
    if (text.startsWith(entry.prefix)) return entry.summary;
  }
  return summarize(description);
}

/**
 * Render the static deferred-tools catalog. It never reads the loaded set:
 * loading a cluster must leave this text byte-identical.
 * @param {object} input - catalog input.
 * @param {Array<{ id: string, name: string, hint?: string, tools: string[] }>} input.clusters - clusters holding deferred tools.
 * @param {Record<string,string>} input.summaries - tool → one-line summary.
 * @param {Record<string,string>} [input.clusterHints] - local cluster id → loading hint overrides.
 * @param {boolean} [input.ptc] - true when rendered for a PTC root (`run_code` program bindings).
 * @returns {string} prompt section text, or '' when no tool is deferred.
 */
/**
 * Detect whether one text sample is predominantly Chinese (CJK >= 20% of non-whitespace chars).
 * @param {string} text - description text.
 * @returns {boolean} true when Chinese-dominant.
 */
function isChineseText(text) {
  if (typeof text !== 'string') return false;
  let nonSpace = 0;
  let cjk = 0;
  for (const ch of text) {
    if (/\s/.test(ch)) continue;
    nonSpace += 1;
    const cp = ch.codePointAt(0);
    if (cp >= 0x3400 && cp <= 0x9fff) cjk += 1;
  }
  return nonSpace > 0 && cjk / nonSpace >= 0.2;
}

/**
 * Resolve the effective catalog/loader template language (`'en' | 'zh'`).
 * - `'en'` → `'en'`
 * - `'zh'` → `'zh'`
 * - `'source'` → inspect deferred tool descriptions; `'en'` when >= 50% are
 *   non-Chinese (or when no sample is available), otherwise `'zh'`.
 * @param {string | undefined} language - configured draft language (`'source' | 'en' | 'zh'`).
 * @param {readonly string[]} [descriptions] - original descriptions of deferred tools.
 * @returns {'en' | 'zh'} effective template language.
 */
export function resolveCatalogLanguage(language, descriptions = []) {
  if (language === 'en') return 'en';
  if (language === 'zh') return 'zh';
  let samples = 0;
  let enCount = 0;
  for (const desc of Array.isArray(descriptions) ? descriptions : []) {
    if (typeof desc !== 'string' || desc.trim().length === 0) continue;
    samples += 1;
    if (!isChineseText(desc)) enCount += 1;
  }
  if (samples === 0) return 'en';
  return enCount * 2 >= samples ? 'en' : 'zh';
}

export function catalogText({ clusters, summaries, clusterHints = {}, ptc = false }) {
  const rows = [];
  for (const cluster of clusters) {
    if (cluster.tools.length === 0) continue;
    const items = cluster.tools.map(name => {
      // `Object.hasOwn`: a tool named `constructor` or `toString` must not
      // pick up a native function from the prototype instead of its summary.
      const summary = Object.hasOwn(summaries, name) ? summaries[name] : undefined;
      return summary !== undefined && summary.length > 0 ? `${name} — ${summary}` : name;
    });
    const override = clusterHints != null && Object.hasOwn(clusterHints, cluster.id) ? clusterHints[cluster.id] : undefined;
    const defaultHint = typeof cluster.hintEn === 'string' && cluster.hintEn.trim().length > 0
      ? cluster.hintEn.trim()
      : (typeof cluster.hint === 'string' ? cluster.hint.trim() : '');
    // Single-tool clusters in the on-demand catalog omit cluster hints so the
    // tool's own summary stands alone without redundant framing.
    const hint = cluster.tools.length <= 1
      ? ''
      : (typeof override === 'string' && override.trim().length > 0 ? override.trim() : defaultHint);
    if (typeof cluster.id === 'string' && cluster.id.startsWith('auto:') && cluster.tools.length === 1) {
      rows.push(`- ${items[0]}`);
      continue;
    }
    const label = typeof cluster.catalogNameEn === 'string' && cluster.catalogNameEn.trim().length > 0
      ? cluster.catalogNameEn.trim()
      : (typeof cluster.catalogName === 'string' && cluster.catalogName.trim().length > 0 ? cluster.catalogName.trim() : cluster.name);
    const head = hint.length > 0
      ? `- ${label} [clusters: ${cluster.id}] (${hint})`
      : `- ${label} [clusters: ${cluster.id}]`;
    rows.push(`${head}: ${items.join('; ')}`);
  }
  if (rows.length === 0) return '';
  const howToLoad = ptc === true
    ? `How to load: call ${LOADER_TOOL} inside ${RESERVED_TOOL}. Prefer \`names\` for specific tools; pass \`clusters\` only when multiple paired tools in the same cluster are needed. Unlocked bindings take effect on the next ${RESERVED_TOOL} turn (not in the current step), so batch-load needed tools together.`
    : `How to load: call ${LOADER_TOOL}. Prefer \`names\` for specific tools; pass \`clusters\` only when multiple paired tools in the same cluster are needed to avoid bloating the tool list. Do not call folded tools in parallel with ${LOADER_TOOL} in the same turn; batch-load all needed tools in one ${LOADER_TOOL} call first, then call them once unlocked.`;
  return [
    '## On-Demand Tool Catalog',
    'The full definitions of the following tools are not resident in this session and cannot be called until unlocked; load them only when needed.',
    howToLoad,
    'Do not reload tools that are already in your active tool list.',
    '',
    ...rows,
  ].join('\n');
}

/**
 * Retirement notice emitted when `tool-governance:catalog` is withdrawn mid-session.
 * @returns {string} English control-plane retirement message.
 */
export function catalogRetirementText() {
  return `Tool governance has stopped and the on-demand tool catalog no longer applies; use your current tool list and do not call ${LOADER_TOOL}.`;
}

/** Levenshtein edit distance between two strings, counted in code points. */
function editDistance(a, b) {
  if (a === b) return 0;
  const left = Array.from(a);
  const right = Array.from(b);
  if (left.length === 0) return right.length;
  if (right.length === 0) return left.length;
  let prev = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i += 1) {
    const curr = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[right.length];
}

/** Split an identifier into lowercase semantic tokens. */
function tokenizeIdentifier(value) {
  return new Set(
    String(value)
      .toLowerCase()
      .split(/[^a-z0-9]+/u)
      .filter(token => token.length > 0),
  );
}

/**
 * Return up to `limit` close candidate names for an unknown tool or cluster id.
 * @param {string} raw - unknown requested name.
 * @param {Iterable<string>} candidates - available tool names and cluster ids.
 * @param {number} [limit] - maximum suggestions.
 * @returns {string[]} ranked suggestions.
 */
export function suggestNames(raw, candidates, limit = 3) {
  const query = String(raw ?? '').trim().toLowerCase();
  if (query.length === 0) return [];
  // An over-long query is never a mistyped identifier; skip the quadratic scan.
  if (query.length > MAX_NAME_LENGTH) return [];
  const qTokens = tokenizeIdentifier(query);
  const scored = [];
  const seen = new Set();
  for (const item of candidates) {
    if (typeof item !== 'string' || seen.has(item)) continue;
    seen.add(item);
    const lower = item.toLowerCase();
    const dist = editDistance(query, lower);
    const maxLen = Math.max(query.length, lower.length);
    const sim = maxLen > 0 ? 1 - dist / maxLen : 0;
    const cTokens = tokenizeIdentifier(lower);
    let overlap = 0;
    for (const token of qTokens) {
      if (cTokens.has(token)) overlap += 1;
    }
    const tokenScore = qTokens.size > 0 && cTokens.size > 0 ? overlap / Math.max(qTokens.size, cTokens.size) : 0;
    const substringBonus = lower.includes(query) || query.includes(lower) ? 0.35 : 0;
    const score = Math.max(sim, tokenScore) + substringBonus;
    if (score >= 0.45 || (dist <= 2 && maxLen >= 3)) {
      scored.push({ item, score, dist });
    }
  }
  scored.sort((a, b) => (b.score - a.score) || (a.dist - b.dist) || a.item.localeCompare(b.item));
  return scored.slice(0, limit).map(entry => entry.item);
}

/**
 * Cap the `available` hint list on rejected loads so large MCP catalogs do not
 * flood the tool result. When truncated, also return the loadable cluster ids.
 * @param {string[]} names - sorted remaining loadable tool names.
 * @param {Array<{ id: string, tools: string[] }> | undefined} clusterList - current clusters.
 * @param {number} [limit] - maximum tool names to include.
 * @returns {{ available: string[], availableClusters?: string[], availableTruncated?: boolean }} bounded hint.
 */
export function capAvailable(names, clusterList, limit = MAX_AVAILABLE_HINT) {
  if (names.length <= limit) return { available: names };
  const nameSet = new Set(names);
  const availableClusters = (clusterList ?? [])
    .filter(cluster => cluster.tools.some(name => nameSet.has(name)))
    .map(cluster => cluster.id);
  const out = {
    available: names.slice(0, limit),
    availableTruncated: true,
  };
  if (availableClusters.length > 0) out.availableClusters = availableClusters;
  return out;
}

/**
 * Expand one loader request against the current environment.
 *
 * Supports partial success (v1.44): valid targets still load even when another
 * requested name is rejected. Explicit `names` remain capped at `MAX_LOAD_BATCH`,
 * whereas `clusters` expansion may exceed that cap for large MCP clusters.
 * @param {object} input - request and environment.
 * @param {unknown} input.names - requested tool names.
 * @param {unknown} input.clusters - requested cluster ids.
 * @param {Array<{ id: string, tools: string[] }>} input.clusterList - current clusters.
 * @param {Set<string>} input.existing - registered tool names.
 * @param {Set<string>} input.loadable - names whose definitions are folded away and can be unlocked.
 * @param {Set<string>} input.disabled - permanently denied names.
 * @param {Set<string>} input.loaded - names already unlocked.
 * @param {Set<string>} [input.unavailable] - previously unlocked names that are no longer exposed to this Agent.
 * @returns {{ ok: boolean, loaded: string[], alreadyLoaded: string[], rejected: Array<{ name: string, reason: string, message?: string, suggestions?: string[] }>, available: string[], availableClusters?: string[], availableTruncated?: boolean, targets: string[] }}
 */
export function expandLoadRequest({ names, clusters, clusterList, existing, loadable = new Set(), disabled, loaded, unavailable = new Set() }) {
  const rejected = [];
  const requested = [];
  const pushName = raw => {
    if (typeof raw !== 'string') return;
    const name = raw.trim();
    if (name.length === 0 || requested.includes(name)) return;
    requested.push(name);
  };
  const explicitNames = [];
  if (Array.isArray(names)) {
    for (const raw of names) {
      if (typeof raw !== 'string') continue;
      const name = raw.trim();
      if (name.length === 0 || explicitNames.includes(name)) continue;
      explicitNames.push(name);
    }
  }
  // A name longer than any real identifier is refused before it reaches the
  // suggestion scan, whose edit-distance cost grows with the query length.
  for (const name of explicitNames) {
    if (name.length > MAX_NAME_LENGTH) rejected.push({ name, reason: 'invalid', message: `工具名超过 ${MAX_NAME_LENGTH} 个字符` });
  }
  const oversizedNames = new Set(rejected.map(entry => entry.name));
  if (Array.isArray(clusters)) {
    for (const raw of clusters) {
      if (typeof raw !== 'string') continue;
      if (raw.trim().length > MAX_NAME_LENGTH) rejected.push({ name: raw.trim(), reason: 'invalid', message: `工具簇标识超过 ${MAX_NAME_LENGTH} 个字符` });
    }
  }
  // Only names the model can still unlock belong in `available`: listing
  // resident tools invites pointless loads and dilutes the correction hint.
  const available = [...loadable]
    .filter(name => name !== RESERVED_TOOL && name !== LOADER_TOOL && !disabled.has(name) && !loaded.has(name) && !unavailable.has(name))
    .sort();
  const availableClusters = (clusterList ?? [])
    .filter(cluster => cluster.tools.some(name => available.includes(name)))
    .map(cluster => cluster.id);
  const suggestionPool = [...available, ...availableClusters];

  if (explicitNames.length > MAX_LOAD_BATCH) {
    rejected.push({
      name: 'names',
      reason: 'batch_limit',
      message: `At most ${MAX_LOAD_BATCH} tool names per batch (received ${explicitNames.length}); split into multiple calls or pass clusters.`,
    });
  } else {
    for (const name of explicitNames) {
      // An over-long name was already refused above; keep it out of the
      // suggestion pool scan below.
      if (oversizedNames.has(name)) continue;
      pushName(name);
    }
  }
  if (Array.isArray(clusters)) {
    for (const raw of clusters) {
      if (typeof raw !== 'string') continue;
      const id = raw.trim();
      if (id.length === 0 || id.length > MAX_NAME_LENGTH) continue;
      const cluster = (clusterList ?? []).find(item => item.id === id);
      if (cluster === undefined) {
        const suggestions = suggestNames(id, suggestionPool);
        rejected.push(suggestions.length > 0 ? { name: id, reason: 'unknown', suggestions } : { name: id, reason: 'unknown' });
        continue;
      }
      for (const name of cluster.tools) pushName(name);
    }
  }
  if (requested.length === 0 && rejected.length === 0) {
    rejected.push({
      name: LOADER_TOOL,
      reason: 'empty_request',
      message: 'Provide at least one valid tool name (names) or cluster ID (clusters).',
    });
  }
  const targets = [];
  const alreadyLoaded = [];
  for (const name of requested) {
    if (name === RESERVED_TOOL || name === LOADER_TOOL) {
      rejected.push({ name, reason: 'reserved' });
      continue;
    }
    // A disabled tool is masked for this Agent, so it is absent from the live
    // view; the configuration, not the view, is what knows it exists.
    if (disabled.has(name)) {
      rejected.push({ name, reason: 'disabled' });
      continue;
    }
    if (unavailable.has(name)) {
      rejected.push({
        name,
        reason: 'failed',
        message: 'Tool was previously unlocked but is no longer exposed to this Agent (hidden or withdrawn upstream).',
      });
      continue;
    }
    if (!existing.has(name)) {
      const suggestions = suggestNames(name, suggestionPool);
      rejected.push(suggestions.length > 0 ? { name: name, reason: 'unknown', suggestions } : { name: name, reason: 'unknown' });
      continue;
    }
    if (loaded.has(name) || !loadable.has(name)) {
      alreadyLoaded.push(name);
      continue;
    }
    targets.push(name);
  }
  const ok = rejected.length === 0;
  const remainingAvailable = ok ? [] : available.filter(name => !targets.includes(name));
  const capped = ok ? { available: [] } : capAvailable(remainingAvailable, clusterList);
  const out = {
    ok,
    loaded: targets,
    alreadyLoaded: alreadyLoaded.sort(),
    rejected,
    available: capped.available,
    targets,
  };
  if (capped.availableClusters !== undefined) out.availableClusters = capped.availableClusters;
  if (capped.availableTruncated === true) out.availableTruncated = true;
  return out;
}

/**
 * Best-effort MCP server name parsed from `mcp__<server>__<raw>`.
 * Parsing this back is outside the host's contract (normalization/truncation is
 * lossy), so a miss is harmless: the candidate simply matches no section.
 * @param {string} name - tool name.
 * @returns {string | undefined} server segment.
 */
function mcpServerOf(name) {
  if (typeof name !== 'string' || !name.startsWith('mcp__')) return undefined;
  const rest = name.slice('mcp__'.length);
  const separator = rest.indexOf('__');
  if (separator <= 0) return undefined;
  return rest.slice(0, separator);
}

/** Prompt sections that exist independently of tool registration. */
const STATIC_SECTION_GROUPS = Object.freeze({
  'tool:bash': ['bash'],
  'tool:pwsh': ['pwsh'],
  'tool:jobs': ['job_output', 'job_kill', 'job_list'],
  'tool:goal': ['create_goal', 'update_goal', 'get_goal'],
  'tool:pty': ['pty'],
  'tool:pty-panel': ['pty_panel'],
  'tool:ralph': ['ralph'],
  'tool:session-query': ['session_query'],
  'tool:schedule': ['schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit'],
  'team:policy': ['team_task_create', 'team_task_list', 'team_task_get', 'team_task_update'],
});

/**
 * Static `tool:*` and MCP sections that name masked tools.
 * A group section is withdrawn whole when any member is masked. For MCP
 * servers:
 * - When an active DSH 0.3.0 `McpToolLoader` (`mcp__<server>__load_tools`) is
 *   present and not masked, `mcp:<server>:tools` belongs to that loader and is
 *   never withdrawn.
 * - When `existing` is supplied and every non-loader tool of an eager MCP
 *   server is masked, the server-level instruction section `mcp:<server>` is
 *   withdrawn too so stale server instructions do not advertise hidden tools.
 * @param {Set<string>} masked - names masked for this Agent.
 * @param {Iterable<[string, string]>} [declared] - `[section, toolName]` pairs read from tool definitions' `guidance.section`, covering shared sections the name-based derivation cannot know.
 * @param {Iterable<string>} [existing] - live tool names visible to the Agent before masking, used to distinguish on-demand MCP loaders and all-masked eager servers.
 * @returns {Set<string>} section names to withdraw.
 */
export function hiddenStaticSections(masked, declared, existing) {
  const out = new Set();
  for (const [section, names] of Object.entries(STATIC_SECTION_GROUPS)) {
    if (names.some(name => masked.has(name))) out.add(section);
  }
  for (const [section, source] of declared ?? []) {
    if (masked.has(source)) out.add(section);
  }
  const activeMcpLoaders = new Set();
  const maskedMcpLoaders = new Set();
  let mcpServerTools;
  if (existing !== undefined) {
    mcpServerTools = new Map();
    for (const name of existing) {
      const server = mcpServerOf(name);
      if (server === undefined) continue;
      if (isConflictLoader(name)) {
        if (masked.has(name)) maskedMcpLoaders.add(server);
        else activeMcpLoaders.add(server);
        continue;
      }
      let set = mcpServerTools.get(server);
      if (set === undefined) {
        set = new Set();
        mcpServerTools.set(server, set);
      }
      set.add(name);
    }
  }
  const maskedMcpServers = new Set();
  for (const name of masked) {
    if (name === RESERVED_TOOL) continue;
    const server = mcpServerOf(name);
    if (server !== undefined) {
      maskedMcpServers.add(server);
      if (!activeMcpLoaders.has(server)) out.add(`mcp:${server}:tools`);
    }
    out.add(`tool:${name}`);
  }
  if (mcpServerTools !== undefined) {
    for (const server of maskedMcpServers) {
      if (activeMcpLoaders.has(server)) continue;
      const serverTools = mcpServerTools.get(server);
      const allNonLoaderMasked = serverTools !== undefined && serverTools.size > 0 && [...serverTools].every(toolName => masked.has(toolName));
      const loaderOnlyMasked = maskedMcpLoaders.has(server) && (serverTools === undefined || serverTools.size === 0 || allNonLoaderMasked);
      if (allNonLoaderMasked || loaderOnlyMasked) {
        out.add(`mcp:${server}`);
      }
    }
  }
  return out;
}

/**
 * Static `tool:*` and MCP section names associated with a newly loaded tool batch.
 * @param {Iterable<string>} toolNames - unlocked tool names.
 * @returns {string[]} sorted candidate section names.
 */
export function sectionsForTools(toolNames) {
  const set = new Set(toolNames);
  const out = new Set();
  for (const [section, names] of Object.entries(STATIC_SECTION_GROUPS)) {
    if (names.some(name => set.has(name))) out.add(section);
  }
  for (const name of set) {
    if (name === RESERVED_TOOL || name === LOADER_TOOL || isConflictLoader(name)) continue;
    const server = mcpServerOf(name);
    if (server !== undefined) {
      out.add(`mcp:${server}`);
      out.add(`mcp:${server}:tools`);
    }
    out.add(`tool:${name}`);
  }
  return [...out].sort();
}
