/**
 * Saved drafting route (`tool-governance-draft.json`).
 *
 * The panel lets the user pick which provider and model draft catalog
 * summaries. That choice is a profile preference about how summaries are
 * generated, not a summary override, so it lives in its own file. Removing the
 * file means "follow the profile's default model" again.
 * @module tool-governance/core/draft
 */
import { profileFilePath, readJsonConfigFile, removeConfigFile, writeAtomicText } from './fs-store.js';
import { DEFAULT_LENGTH_TIER, isLengthTier, resolveLengthTier } from './summaries.js';

/** Supported drafting-route schema version. */
export const DRAFT_SCHEMA_VERSION = 1;

/** Supported AI drafting language modes (English recommended default). */
export const DRAFT_LANGUAGES = Object.freeze(['en', 'source', 'zh']);

/** Default AI drafting language mode: concise English to align with the English control plane and save tokens. */
export const DEFAULT_DRAFT_LANGUAGE = 'en';

/** Whether a value names a known drafting language mode. */
export function isDraftLanguage(value) {
  return typeof value === 'string' && DRAFT_LANGUAGES.includes(value);
}

/** Resolve a saved language preference, reporting an unrecognized value instead of throwing. */
export function resolveDraftLanguage(value) {
  if (value === undefined || value === null) return { language: DEFAULT_DRAFT_LANGUAGE };
  if (isDraftLanguage(value)) return { language: value };
  return {
    language: DEFAULT_DRAFT_LANGUAGE,
    warning: `ignored unknown draft language ${JSON.stringify(value)}; using ${DEFAULT_DRAFT_LANGUAGE}`,
  };
}

/** Language options metadata safe to hand to the panel. */
export function draftLanguageList() {
  return DRAFT_LANGUAGES.map(id => ({ id }));
}

/** Provider and model ids come from adapters; allow their usual punctuation. */
const ROUTE_PART = /^[A-Za-z0-9_@][\w.:/@-]*$/u;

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
  return profileFilePath(profileDir, profileName, home, 'tool-governance-draft.json');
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
  const loaded = readJsonConfigFile(path, 'draft route file');
  if (!loaded.exists) {
    return { route: undefined, lengthTier: DEFAULT_LENGTH_TIER, language: DEFAULT_DRAFT_LANGUAGE, warnings: [], corrupt: false, exists: false, readable: true };
  }
  if (!loaded.readable || loaded.corrupt) {
    return { route: undefined, lengthTier: DEFAULT_LENGTH_TIER, language: DEFAULT_DRAFT_LANGUAGE, warnings: loaded.warnings, corrupt: true, exists: true, readable: loaded.readable };
  }
  const raw = loaded.raw;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { route: undefined, lengthTier: DEFAULT_LENGTH_TIER, language: DEFAULT_DRAFT_LANGUAGE, warnings: [`draft route file ${path} is not a JSON object`], corrupt: true, exists: true, readable: true };
  }
  const warnings = [];
  if (raw.schemaVersion !== DRAFT_SCHEMA_VERSION) {
    warnings.push(`draft route schema ${JSON.stringify(raw.schemaVersion)} is not supported (${DRAFT_SCHEMA_VERSION})`);
    return { route: undefined, lengthTier: DEFAULT_LENGTH_TIER, language: DEFAULT_DRAFT_LANGUAGE, warnings, corrupt: true, exists: true, readable: true };
  }
  const route = normalizeRoute(raw?.route);
  if (route === undefined && raw?.route !== undefined && raw?.route !== null) {
    warnings.push('ignored draft route with a missing or malformed provider/model pair');
  }
  const tier = resolveLengthTier(raw?.lengthTier);
  if (tier.warning !== undefined) warnings.push(tier.warning);
  const lang = resolveDraftLanguage(raw?.language);
  if (lang.warning !== undefined) warnings.push(lang.warning);
  return { route, lengthTier: tier.tier, language: lang.language, warnings, corrupt: false, exists: true, readable: true };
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
 * @param {string} [language] - drafting language mode.
 * @returns {{ written: boolean, route?: { provider: string, model: string }, lengthTier: string, language: string }} outcome.
 */
export function writeDraftRoute(path, route, lengthTier, language) {
  const hasRouteArg = route !== undefined && route !== null;
  const clean = normalizeRoute(route);
  if (hasRouteArg && clean === undefined) {
    throw new Error('draft route must specify valid provider and model strings');
  }
  const tier = isLengthTier(lengthTier) ? lengthTier : DEFAULT_LENGTH_TIER;
  const lang = isDraftLanguage(language) ? language : DEFAULT_DRAFT_LANGUAGE;
  if (clean === undefined && tier === DEFAULT_LENGTH_TIER && lang === DEFAULT_DRAFT_LANGUAGE) {
    removeConfigFile(path);
    return { written: false, lengthTier: tier, language: lang };
  }
  const document = {
    schemaVersion: DRAFT_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    ...(clean === undefined ? {} : { route: clean }),
    lengthTier: tier,
    language: lang,
  };
  writeAtomicText(path, `${JSON.stringify(document, null, 2)}\n`);
  return { written: true, route: clean, lengthTier: tier, language: lang };
}
