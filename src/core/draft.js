/**
 * Saved drafting route (`tool-governance-draft.json`).
 *
 * The panel lets the user pick which provider and model draft catalog
 * summaries. That choice is a profile preference about how summaries are
 * generated, not a summary override, so it lives in its own file. Removing the
 * file means "follow the profile's default model" again.
 * @module tool-governance/core/draft
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { DEFAULT_LENGTH_TIER, isLengthTier, resolveLengthTier } from './summaries.js';

/** Supported drafting-route schema version. */
export const DRAFT_SCHEMA_VERSION = 1;

/** Provider and model ids come from adapters; allow their usual punctuation. */
const ROUTE_PART = /^[A-Za-z0-9][\w.:/@-]*$/u;

const MAX_PROVIDER_LENGTH = 120;
const MAX_MODEL_LENGTH = 200;

/**
 * Resolve the drafting-route file next to the policy file.
 * @param {string | undefined} profileDir - `ctx.profileContext.dir` when available.
 * @param {string | undefined} profileName - `ctx.profileContext.name`.
 * @param {string} home - DSH home directory.
 * @returns {string} absolute path.
 */
export function draftPath(profileDir, profileName, home) {
  if (typeof profileDir === 'string' && profileDir.length > 0) return join(profileDir, 'tool-governance-draft.json');
  const name = typeof profileName === 'string' && profileName.length > 0 ? profileName : 'web';
  return join(home, 'profiles', name, 'tool-governance-draft.json');
}

/**
 * Normalize a provider/model pair. Both parts are required; a missing or
 * malformed part yields `undefined` so the caller can reject the request.
 * @param {unknown} value - candidate `{ provider, model }`.
 * @returns {{ provider: string, model: string } | undefined} normalized route.
 */
export function normalizeRoute(value) {
  if (value === null || typeof value !== 'object') return undefined;
  const provider = typeof value.provider === 'string' ? value.provider.trim() : '';
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  if (provider.length === 0 || provider.length > MAX_PROVIDER_LENGTH) return undefined;
  if (model.length === 0 || model.length > MAX_MODEL_LENGTH) return undefined;
  if (!ROUTE_PART.test(provider) || !ROUTE_PART.test(model)) return undefined;
  return { provider, model };
}

/**
 * Read the drafting-route file. A missing file means "follow the profile
 * default" plus the default summary length tier; broken bytes degrade to the
 * same state without rewriting them. An unrecognized `lengthTier` also falls
 * back to the default, with a warning, and the bytes stay untouched.
 * @param {string} path - route file path.
 * @returns {{ route?: { provider: string, model: string }, lengthTier: string, warnings: string[], corrupt: boolean, exists: boolean }}
 */
export function readDraftRoute(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { route: undefined, lengthTier: DEFAULT_LENGTH_TIER, warnings: [], corrupt: false, exists: false };
    return { route: undefined, lengthTier: DEFAULT_LENGTH_TIER, warnings: [`cannot read draft route file ${path}: ${error?.message ?? error}`], corrupt: true, exists: true };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { route: undefined, lengthTier: DEFAULT_LENGTH_TIER, warnings: [`draft route file ${path} is not valid JSON: ${error?.message ?? error}`], corrupt: true, exists: true };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { route: undefined, lengthTier: DEFAULT_LENGTH_TIER, warnings: [`draft route file ${path} is not a JSON object`], corrupt: true, exists: true };
  }
  const warnings = [];
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== DRAFT_SCHEMA_VERSION) {
    warnings.push(`draft route schema ${raw.schemaVersion} is not supported (${DRAFT_SCHEMA_VERSION})`);
    return { route: undefined, lengthTier: DEFAULT_LENGTH_TIER, warnings, corrupt: true, exists: true };
  }
  const route = normalizeRoute(raw?.route);
  if (route === undefined && raw?.route !== undefined && raw?.route !== null) {
    warnings.push('ignored draft route with a missing or malformed provider/model pair');
  }
  const tier = resolveLengthTier(raw?.lengthTier);
  if (tier.warning !== undefined) warnings.push(tier.warning);
  return { route, lengthTier: tier.tier, warnings, corrupt: false, exists: true };
}

/**
 * Write the drafting-route file atomically, or remove it when no route is
 * given and the tier is still the default. Removal restores the profile-default
 * fallback.
 *
 * The route and the tier share one file so a profile keeps both preferences
 * together, but they are independent: resetting the model clears only the
 * route, so a saved tier survives it.
 * @param {string} path - route file path.
 * @param {{ provider: string, model: string } | null | undefined} route - route to save.
 * @param {string} [lengthTier] - tier to persist; unknown values fall back to the default.
 * @returns {{ written: boolean, route?: { provider: string, model: string }, lengthTier: string }} outcome.
 */
export function writeDraftRoute(path, route, lengthTier) {
  const clean = normalizeRoute(route);
  const tier = isLengthTier(lengthTier) ? lengthTier : DEFAULT_LENGTH_TIER;
  if (clean === undefined && tier === DEFAULT_LENGTH_TIER) {
    try {
      rmSync(path, { force: true });
    } catch (error) {
      // `force` only suppresses ENOENT; surface real filesystem failures.
      throw error;
    }
    return { written: false, lengthTier: tier };
  }
  const document = {
    schemaVersion: DRAFT_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    ...(clean === undefined ? {} : { route: clean }),
    lengthTier: tier,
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
    try {
      const dirFd = openSync(dirname(path), 'r');
      try {
        fsyncSync(dirFd);
      } finally {
        closeSync(dirFd);
      }
    } catch {
      // Directory fsync is best-effort.
    }
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // Already renamed or never created.
    }
    throw error;
  }
  return { written: true, route: clean, lengthTier: tier };
}
