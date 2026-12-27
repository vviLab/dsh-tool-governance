/**
 * DSH 0.4 auxiliary-model integration for the drafting route.
 *
 * The host's `auxiliaryModel` service is optional. Older DSH versions never
 * expose it, and every failure here degrades to the existing profile-default
 * behaviour instead of breaking drafting.
 * @module tool-governance/core/aux-model
 */

/** Task descriptor declared for the drafting slot. */
export const DRAFT_AUX_TASK = Object.freeze({
  id: 'tool-governance-draft',
  label: Object.freeze({ zh: '工具治理文案起草', en: 'Tool governance drafting' }),
  defaultModel: 'auxiliary',
  defaultEffort: 'lowest',
});

/** Settings namespace the host derives for `DRAFT_AUX_TASK.id`. */
export const DRAFT_AUX_SETTINGS_NS = `auxiliary-model-${DRAFT_AUX_TASK.id}`;

/** Host package exposing the official `AuxiliaryModel.bindSlot` helper. */
const AUXILIARY_MODEL_PACKAGE = '@deepseek-ai/dsh-auxiliary-model';

/**
 * Extract a provider/model route from an auxiliary-model resolution result.
 * @param {unknown} result - `bindSlot().resolve()` or `service.select()` result.
 * @returns {{ provider: string, model: string } | undefined} normalized route.
 */
function routeOf(result) {
  const route = result?.route;
  if (typeof route?.provider !== 'string' || route.provider.length === 0) return undefined;
  if (typeof route?.model !== 'string' || route.model.length === 0) return undefined;
  return { provider: route.provider, model: route.model };
}

/**
 * Keep the host's `configure()` control selector alongside the route so draft
 * requests can apply the declared task reasoning policy (lowest effort) and
 * any live preference.
 * @param {unknown} result - resolution result.
 * @returns {{ provider: string, model: string, configure?: (controls: object, info: object) => object } | undefined} normalized resolution.
 */
function resolutionOf(result) {
  const route = routeOf(result);
  if (route === undefined) return undefined;
  return typeof result?.configure === 'function' ? { ...route, configure: result.configure } : route;
}

/**
 * Build a lazy auxiliary-model route resolver.
 *
 * Prefers the documented `AuxiliaryModel.bindSlot(ctx, task, 'builtin')` entry
 * when the host package can be resolved, and falls back to capability-probing
 * the service's own `register`/`select` methods (same descriptor and settings
 * namespace). The resolved route and the host's `configure()` control selector
 * are forwarded; draft requests apply the latter through `llm.prepareCall()`.
 * @param {object} options - resolver dependencies.
 * @param {object} [options.ctx] - plugin context passed to `bindSlot`.
 * @param {() => object | undefined} options.getService - current `auxiliaryModel` service.
 * @param {() => Promise<object>} [options.loadModule] - host module loader (tests inject).
 * @param {(message: string) => void} [options.logger] - diagnostic sink.
 * @returns {{ resolve(primary: object | (() => object | undefined) | undefined, signal?: AbortSignal): Promise<{ provider: string, model: string, configure?: (controls: object, info: object) => object } | undefined>, dispose(): void }} resolver.
 */
export function createDraftAuxRoute({
  ctx,
  getService,
  loadModule = () => import(AUXILIARY_MODEL_PACKAGE),
  logger = () => {},
} = {}) {
  let disposed = false;
  let moduleLoaded = false;
  let binder;
  let slot;
  let fallbackService;
  let fallbackDisposer;
  /** Services where an empty preference was already attempted. */
  const preferenceAttempts = new WeakSet();
  const preferenceDisposers = new Set();

  function release(off) {
    if (typeof off !== 'function') return;
    try {
      off();
    } catch {
      // The host already released the registration.
    }
  }

  function disposeFallback() {
    const off = fallbackDisposer;
    fallbackDisposer = undefined;
    fallbackService = undefined;
    release(off);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    disposeFallback();
    for (const off of preferenceDisposers) release(off);
    preferenceDisposers.clear();
    slot = undefined;
  }

  /**
   * Suppress "Missing or disabled <settingsNs> row" warnings by registering an
   * empty preference. A conflict means another live owner (for example the
   * previous hot-reloaded instance) already supplies it; ignore and keep going.
   */
  function ensurePreference(service) {
    if (disposed || typeof service?.registerPreference !== 'function' || preferenceAttempts.has(service)) return;
    preferenceAttempts.add(service);
    try {
      const off = service.registerPreference(DRAFT_AUX_TASK.id, () => ({}));
      if (typeof off === 'function') preferenceDisposers.add(off);
    } catch {
      // Duplicate preference from a live owner: leave its registration alone.
    }
  }

  async function loadBinder() {
    if (moduleLoaded) return binder;
    moduleLoaded = true;
    try {
      const mod = await loadModule();
      const candidate = mod?.AuxiliaryModel ?? mod?.default;
      if (typeof candidate?.bindSlot === 'function') binder = candidate;
    } catch {
      // The host package is not resolvable from this installation; the
      // service capability fallback below still works.
    }
    return binder;
  }

  function ensureFallback(service) {
    if (disposed || typeof service?.register !== 'function' || typeof service?.select !== 'function') return false;
    if (fallbackService === service && fallbackDisposer !== undefined) return true;
    disposeFallback();
    try {
      service.checkDeclaration?.(DRAFT_AUX_TASK.id);
      const descriptor = {
        ...DRAFT_AUX_TASK,
        label: DRAFT_AUX_TASK.label,
        settingsNs: DRAFT_AUX_SETTINGS_NS,
      };
      const off = service.register(descriptor);
      fallbackService = service;
      fallbackDisposer = typeof off === 'function' ? off : () => {};
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Resolve the drafting route through the auxiliary model, or `undefined` when
   * the service is unavailable, refuses the task, or has no route.
   * @param {object | (() => object | undefined) | undefined} primary - fallback selection.
   * @param {AbortSignal} [signal] - optional cancellation signal.
   * @returns {Promise<{ provider: string, model: string, configure?: (controls: object, info: object) => object } | undefined>} resolved route with optional host control selector.
   */
  async function resolve(primary, signal) {
    if (disposed) return undefined;
    let service;
    try {
      service = getService?.();
    } catch {
      service = undefined;
    }
    if (disposed || service === undefined) return undefined;
    ensurePreference(service);
    if (slot === undefined) {
      const official = await loadBinder();
      if (disposed) return undefined;
      if (official !== undefined) {
        try {
          slot = official.bindSlot(ctx, DRAFT_AUX_TASK, 'builtin');
        } catch {
          slot = undefined;
        }
      }
    }
    if (slot !== undefined) {
      try {
        const result = await slot.resolve(primary, signal);
        const resolution = resolutionOf(result);
        if (resolution !== undefined) return resolution;
      } catch {
        // Fall through to the service-level fallback; the caller then falls
        // back to the profile default.
      }
      if (disposed) return undefined;
    }
    if (!ensureFallback(service)) return undefined;
    let warned = false;
    const warn = (message) => {
      if (warned) return;
      warned = true;
      logger(String(message ?? ''));
    };
    try {
      const result = await service.select(
        { ...DRAFT_AUX_TASK, label: DRAFT_AUX_TASK.label, settingsNs: DRAFT_AUX_SETTINGS_NS },
        warn,
        primary,
        signal,
      );
      return resolutionOf(result);
    } catch {
      return undefined;
    }
  }

  return { resolve, dispose };
}
