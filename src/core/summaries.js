/**
 * Local summary overrides (`tool-governance-summaries.json`).
 *
 * The factory table ships with the package and is replaced wholesale on
 * upgrade; this file only carries the entries a human or a drafting pass
 * changed. They are merged per tool at render time, so an upgrade that adds
 * new tools keeps working and a stale entry simply stops matching its prefix.
 * @module tool-governance/core/summaries
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';

/** Supported override schema version. */
export const SUMMARIES_SCHEMA_VERSION = 1;

/** Hard cap on one summary, in Unicode code points. */
export const SUMMARY_MAX_LENGTH = 120;

/** Hard cap on one cluster loading hint, in Unicode code points. */
export const CLUSTER_HINT_MAX_LENGTH = 80;

/**
 * Writing scale for one drafting pass.
 *
 * A tier is a preference about how the model phrases a summary, not a
 * rendering parameter: it bounds the prompt, the request shape and the output
 * budget of the next draft, and it never changes the stored cap or the text a
 * running session already received. `batch` and `maxTokens` move together with
 * the length: a detailed draft is roughly five times longer, so the same
 * 24-per-request shape would truncate the JSON reply.
 */
export const LENGTH_TIERS = Object.freeze({
  compact: Object.freeze({
    id: 'compact',
    label: '紧凑',
    max: 14,
    maxEn: 28,
    batch: 24,
    maxTokens: 1200,
    descriptionChars: 600,
    guidance: Object.freeze([
      '你在为 DeepSeek Harness 的按簇工具目录写一句话摘要。输入已按工具簇分组（含簇名、簇导语与簇内工具）。',
      '规则：中文；不超过 14 个字；动词或名词短语开头；省略同簇已表达的重复主语，突出同簇工具间的动作差异；不出现括号、引号、句末标点；不重复工具名。',
      '只输出一个 JSON 对象，键是工具名，值是摘要字符串，不要任何解释或代码块。',
    ]),
  }),
  standard: Object.freeze({
    id: 'standard',
    label: '标准',
    max: 30,
    maxEn: 60,
    batch: 24,
    maxTokens: 1600,
    descriptionChars: 900,
    guidance: Object.freeze([
      '你在为 DeepSeek Harness 的按簇工具目录写一句话摘要。输入已按工具簇分组（含簇名、簇导语与簇内工具）。',
      '规则：中文；不超过 30 个字；动词或名词短语开头；省略同簇已表达的重复主语，突出同簇工具间的动作与适用边界差异；不出现引号与句末标点；不重复工具名；必要时用一处括号补充参数或返回形态。',
      '风格样例：独立空上下文执行委派任务 / 继承当前对话前缀并共享缓存 / 按 id 修改、暂停、恢复或删除。',
      '只输出一个 JSON 对象，键是工具名，值是摘要字符串，不要任何解释或代码块。',
    ]),
  }),
  detailed: Object.freeze({
    id: 'detailed',
    label: '详细',
    max: 90,
    maxEn: 120,
    batch: 12,
    maxTokens: 3200,
    descriptionChars: 1200,
    guidance: Object.freeze([
      '你在为 DeepSeek Harness 的按簇工具目录写一句话摘要。输入已按工具簇分组（含簇名、簇导语与簇内工具）。',
      '规则：中文；不超过 90 个字；信息量足够就写足，不要为凑字数堆叠同义短语；省略同簇重复主语并清晰区分同簇工具的边界，依次说明输入、动作、返回与典型用途；不出现引号与句末标点；不重复工具名。',
      '只输出一个 JSON 对象，键是工具名，值是摘要字符串，不要任何解释或代码块。',
    ]),
  }),
});

/** Tier used when the saved preference is missing or unrecognized. */
export const DEFAULT_LENGTH_TIER = 'standard';

/** Tier ids in display order. */
export const LENGTH_TIER_IDS = Object.freeze(Object.keys(LENGTH_TIERS));

/**
 * Whether a value names a known tier.
 * @param {unknown} value - candidate.
 * @returns {boolean} true for `compact`, `standard` or `detailed`.
 */
export function isLengthTier(value) {
  return typeof value === 'string' && Object.hasOwn(LENGTH_TIERS, value);
}

/**
 * Resolve a saved tier, reporting an unrecognized value instead of throwing.
 * @param {unknown} value - saved `lengthTier`.
 * @returns {{ tier: string, warning?: string }} effective tier.
 */
export function resolveLengthTier(value) {
  if (value === undefined || value === null) return { tier: DEFAULT_LENGTH_TIER };
  if (isLengthTier(value)) return { tier: value };
  return {
    tier: DEFAULT_LENGTH_TIER,
    warning: `ignored unknown summary length tier ${JSON.stringify(value)}; using ${DEFAULT_LENGTH_TIER}`,
  };
}

/**
 * Tier facts safe to hand to the panel.
 * @returns {Array<{ id: string, label: string, max: number, batch: number, maxTokens: number, descriptionChars: number }>} tiers.
 */
export function lengthTierList() {
  return LENGTH_TIER_IDS.map((id) => {
    const spec = LENGTH_TIERS[id];
    return {
      id: spec.id,
      label: spec.label,
      max: spec.max,
      maxEn: spec.maxEn,
      batch: spec.batch,
      maxTokens: spec.maxTokens,
      descriptionChars: spec.descriptionChars,
    };
  });
}

/**
 * System prompt for one drafting pass.
 * @param {string} [tier] - tier id; unknown values fall back to the default.
 * @param {{ includeClusterHints?: boolean, language?: 'source' | 'en' | 'zh' }} [options] - optional cluster hint & language preference.
 * @returns {string} prompt text.
 */
export function summaryDraftPrompt(tier = DEFAULT_LENGTH_TIER, { includeClusterHints = false, language = 'en' } = {}) {
  const spec = LENGTH_TIERS[isLengthTier(tier) ? tier : DEFAULT_LENGTH_TIER];
  const enMax = spec.maxEn ?? spec.max;
  let baseLines;
  if (language === 'en') {
    const styleLine = spec.id === 'compact'
      ? `Rules: write in concise English; at most ${enMax} characters; start with a verb or noun phrase; omit subjects already implied by the cluster and highlight action differences within the cluster; no parentheses, quotes, or trailing punctuation; do not repeat the tool name.`
      : spec.id === 'detailed'
        ? `Rules: write in concise English; at most ${enMax} characters; fill with useful detail without padding synonyms; omit redundant cluster subjects and clearly separate boundaries within the cluster by covering input, action, return value, and typical use; no quotes or trailing punctuation; do not repeat the tool name.`
        : `Rules: write in concise English; at most ${enMax} characters; start with a verb or noun phrase; omit subjects already implied by the cluster and highlight action/boundary differences; no quotes or trailing punctuation; do not repeat the tool name; use at most one parenthetical for key input/output shape if needed.`;
    baseLines = [
      'You are writing one-line summaries for DeepSeek Harness on-demand clustered tool catalogs. Input is grouped by tool cluster (with cluster name, optional hint, requested tools, and optional read-only siblingTools for contrast).',
      styleLine,
      'Output ONLY a single JSON object mapping each requested tool name in `tools` to its summary string (never include read-only `siblingTools`), with no explanation or code fences.',
    ];
  } else if (language === 'source') {
    const langRule = '严格保持每条工具原文 description 的原始语言（英文原文用英文写，中文原文用中文写，禁止擅自翻译）';
    baseLines = spec.guidance.map((line, index) => (index === 1 ? line.replace('规则：中文；', `规则：${langRule}；`) : line));
    baseLines.splice(baseLines.length - 1, 0, '若簇中附带只读参考字段 `siblingTools`，仅用于横向区分同簇动作差异，不要在输出中返回 `siblingTools` 的摘要。');
  } else {
    baseLines = [...spec.guidance];
    baseLines.splice(baseLines.length - 1, 0, '若簇中附带只读参考字段 `siblingTools`，仅用于横向区分同簇动作差异，不要在输出中返回 `siblingTools` 的摘要。');
  }
  if (!includeClusterHints) return baseLines.join('\n');
  const lines = baseLines.slice(0, -1);
  if (language === 'en') {
    lines.push(
      'Also draft a short English usage hint ONLY for clusters marked `draftClusterHint: true` (at most 55 characters summarizing when to load it; no quotes or trailing punctuation; omit single-tool clusters).',
      'Output ONLY a single JSON object shaped as {"tools":{"<toolName>":"<summary>"},"clusters":{"<clusterId>":"<usageHint>"}}, with no explanation or code fences.',
    );
  } else if (language === 'source') {
    lines.push(
      '同时仅为标记了 `draftClusterHint: true` 的多工具簇起草一句适用场景导语（语言与该簇工具原文主导语言一致，不超过 35 个字符，概括适用场景，不要以"时加载"结尾，不含引号与句末标点；单工具簇不要生成导语）。',
      '只输出一个 JSON 对象，格式为 {"tools":{"<工具名>":"<摘要>"},"clusters":{"<簇id>":"<适用场景导语>"}}，不要任何解释或代码块。',
    );
  } else {
    lines.push(
      '同时仅为标记了 `draftClusterHint: true` 的多工具簇起草一句适用场景导语（中文，不超过 35 个字，概括适用场景，不要以"时加载"结尾，不含引号与句末标点；单工具簇不要生成导语）。',
      '只输出一个 JSON 对象，格式为 {"tools":{"<工具名>":"<摘要>"},"clusters":{"<簇id>":"<适用场景导语>"}}，不要任何解释或代码块。',
    );
  }
  return lines.join('\n');
}

/**
 * Length of a string in Unicode code points.
 *
 * `String#length` counts UTF-16 code units, so an astral character (an emoji
 * or a rare CJK extension) counts as two and would let a "120-character"
 * summary exceed the documented budget.
 * @param {string} text - measured text.
 * @returns {number} code point count.
 */
export function codePointLength(text) {
  return Array.from(String(text)).length;
}

/**
 * Truncate a string to at most `max` Unicode code points.
 * @param {string} text - source text.
 * @param {number} [max] - cap in code points.
 * @returns {string} prefix that does not split a surrogate pair.
 */
export function truncateCodePoints(text, max = SUMMARY_MAX_LENGTH) {
  const chars = Array.from(String(text));
  return chars.length <= max ? String(text) : chars.slice(0, max).join('');
}

/** Tool names allowed as override keys. */
const NAME_PATTERN = /^[A-Za-z_][\w.:-]*$/u;

/**
 * Define an own data property, even for a tool named `__proto__` (which
 * `NAME_PATTERN` allows). `target[key] = value` would hit the prototype setter.
 * @param {object} target - object to mutate.
 * @param {string} key - property name.
 * @param {unknown} value - property value.
 */
function setOwn(target, key, value) {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

/** Cluster ids allowed as cluster-hint override keys. */
const CLUSTER_ID_PATTERN = /^[A-Za-z0-9_][\w.:-]*$/u;

/** Whether a string is a valid cluster id key. */
export function isValidClusterId(id) {
  return typeof id === 'string' && CLUSTER_ID_PATTERN.test(id);
}

/** Whether a string is a valid tool name key for the override table. */
export function isValidToolName(name) {
  return typeof name === 'string' && NAME_PATTERN.test(name);
}

/**
 * Resolve the override file next to the policy file.
 * @param {string | undefined} profileDir - `ctx.profileContext.dir` when available.
 * @param {string | undefined} profileName - `ctx.profileContext.name`.
 * @param {string} home - DSH home directory.
 * @returns {string} absolute path.
 */
export function summariesPath(profileDir, profileName, home) {
  if (typeof profileDir === 'string' && profileDir.length > 0) return join(profileDir, 'tool-governance-summaries.json');
  const name = typeof profileName === 'string' && profileName.length > 0 ? profileName : 'web';
  return join(home, 'profiles', name, 'tool-governance-summaries.json');
}

/**
 * Normalize one summary: collapse whitespace, drop control characters, trim.
 * @param {unknown} value - candidate text.
 * @returns {string} normalized text, or '' when unusable.
 */
export function normalizeSummary(value) {
  if (typeof value !== 'string') return '';
  // Control characters would break the one-line catalog layout.
  return value.replace(/[\u0000-\u001F\u007F]+/gu, ' ').replace(/\s+/gu, ' ').trim();
}

/**
 * Read the override file. A missing file is an empty map; unreadable or
 * malformed content degrades to an empty map without rewriting the bytes.
 * @param {string} path - override path.
 * @returns {{ entries: Record<string,string>, clusters: Record<string,string>, warnings: string[], corrupt: boolean, exists: boolean }}
 */
export function readSummaries(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { entries: {}, clusters: {}, warnings: [], corrupt: false, exists: false };
    return { entries: {}, clusters: {}, warnings: [`cannot read summaries file ${path}: ${error?.message ?? error}`], corrupt: true, exists: true };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { entries: {}, clusters: {}, warnings: [`summaries file ${path} is not valid JSON: ${error?.message ?? error}`], corrupt: true, exists: true };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { entries: {}, clusters: {}, warnings: [`summaries file ${path} is not a JSON object`], corrupt: true, exists: true };
  }
  const warnings = [];
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== SUMMARIES_SCHEMA_VERSION) {
    warnings.push(`summaries schema ${raw.schemaVersion} is not supported (${SUMMARIES_SCHEMA_VERSION})`);
    return { entries: {}, clusters: {}, warnings, corrupt: true, exists: true };
  }
  if (raw.entries !== undefined && (raw.entries === null || typeof raw.entries !== 'object' || Array.isArray(raw.entries))) {
    warnings.push(`summaries file ${path} has invalid entries field`);
    return { entries: {}, clusters: {}, warnings, corrupt: true, exists: true };
  }
  const entries = {};
  for (const [name, value] of Object.entries(raw?.entries ?? {})) {
    const text = normalizeSummary(value);
    if (text.length === 0) continue;
    if (!NAME_PATTERN.test(name)) {
      warnings.push(`ignored summary for invalid tool name ${name}`);
      continue;
    }
    setOwn(entries, name, truncateCodePoints(text));
  }
  const clusters = {};
  if (raw.clusters !== undefined) {
    if (raw.clusters === null || typeof raw.clusters !== 'object' || Array.isArray(raw.clusters)) {
      warnings.push(`summaries file ${path} has invalid clusters field; ignoring cluster hints`);
    } else {
      for (const [clusterId, value] of Object.entries(raw.clusters)) {
        const hint = normalizeSummary(value);
        if (hint.length === 0) continue;
        if (!CLUSTER_ID_PATTERN.test(clusterId)) {
          warnings.push(`ignored cluster hint for invalid cluster id ${clusterId}`);
          continue;
        }
        setOwn(clusters, clusterId, truncateCodePoints(hint, CLUSTER_HINT_MAX_LENGTH));
      }
    }
  }
  return { entries, clusters, warnings, corrupt: false, exists: true };
}

/**
 * Write the override file atomically. Empty maps remove the file so the
 * factory table takes over again.
 * @param {string} path - override path.
 * @param {Record<string,string>} entries - tool name to summary.
 * @param {Record<string,string>} [clusters] - cluster id to loading hint.
 * @returns {{ written: boolean, count: number, clusterCount: number }}
 */
export function writeSummaries(path, entries, clusters = {}) {
  const clean = {};
  for (const [name, value] of Object.entries(entries ?? {})) {
    if (!NAME_PATTERN.test(name)) continue;
    const text = normalizeSummary(value);
    if (text.length === 0) continue;
    setOwn(clean, name, truncateCodePoints(text));
  }
  const cleanClusters = {};
  for (const [clusterId, value] of Object.entries(clusters ?? {})) {
    if (!CLUSTER_ID_PATTERN.test(clusterId)) continue;
    const hint = normalizeSummary(value);
    if (hint.length === 0) continue;
    setOwn(cleanClusters, clusterId, truncateCodePoints(hint, CLUSTER_HINT_MAX_LENGTH));
  }
  const count = Object.keys(clean).length;
  const clusterCount = Object.keys(cleanClusters).length;
  if (count === 0 && clusterCount === 0) {
    try {
      rmSync(path, { force: true });
    } catch (error) {
      // `force` only suppresses ENOENT; a real permission or I/O failure must
      // surface, otherwise the caller believes the overrides are gone while
      // the old file is still on disk.
      throw error;
    }
    return { written: false, count, clusterCount };
  }
  const document = {
    schemaVersion: SUMMARIES_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    entries: clean,
    ...(clusterCount > 0 ? { clusters: cleanClusters } : {}),
  };
  mkdirSync(dirname(path), { recursive: true });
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
  return { written: true, count, clusterCount };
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
