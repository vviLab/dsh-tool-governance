/**
 * DSH auxiliary-model preference row for the drafting task.
 *
 * This package's `cordis.patch.yml` inserts the row under the id
 * `auxiliary-model-tool-governance-draft`. DSH lists a task on the
 * auxiliary-model settings page once a row owns its settings namespace, so
 * this row gives the drafting task independent model and reasoning-effort
 * controls. It also declares the task itself at startup: a saved or
 * configured drafting route bypasses auxiliary route resolution, and without
 * this declaration DSH would not list the task (or its settings page) at all.
 * The module is also loaded on older hosts: missing services are ignored and
 * the row simply has no effect there.
 * @module tool-governance/aux-slot
 */

import { DRAFT_AUX_SETTINGS_NS, DRAFT_AUX_TASK } from './core/aux-model.js';

let z;
try {
  z = (await import('@deepseek-ai/schemastery')).default;
} catch {
  // Hosts without the packaged schema library still load the row; without a
  // schema the settings page has no fields to edit, but the preference reads
  // the plain config values (empty by default).
}

const exact = z === undefined ? undefined : z.object({
  provider: z.string().min(1).required(),
  model: z.string().min(1).required(),
});

/** Volatile task preference fields, matching DSH's built-in preference row. */
export const Config = z === undefined ? undefined : z.object({
  model: z.union(['auxiliary', 'primary', exact]).volatile(),
  reasoningEffort: z.string().min(1).volatile(),
});

export const name = 'tool-governance-aux-slot';

/**
 * Read a volatile schema field, or return the plain value when Config is absent.
 * @param {unknown} field - schema field accessor or raw config value.
 * @returns {unknown} current value.
 */
function readField(field) {
  if (field !== null && typeof field === 'object' && typeof field.get === 'function') {
    try {
      return field.get();
    } catch {
      return undefined;
    }
  }
  return field;
}

/**
 * Declare the drafting task and register its live preference for the lifetime
 * of this row's Loader entry.
 * @param {object} ctx - Cordis plugin context.
 * @param {object} [config] - row configuration.
 */
export function apply(ctx, config = {}) {
  const read = () => {
    const model = readField(config?.model);
    const reasoningEffort = readField(config?.reasoningEffort);
    return {
      ...(model === undefined ? {} : { model }),
      ...(reasoningEffort === undefined || reasoningEffort === '' ? {} : { reasoningEffort }),
    };
  };
  ctx.inject?.(['auxiliaryModel'], (child) => {
    const service = child.auxiliaryModel;
    if (service === undefined) return;
    if (typeof service.register === 'function') {
      child.effect(() => {
        try {
          const off = service.register({
            ...DRAFT_AUX_TASK,
            label: DRAFT_AUX_TASK.label,
            settingsNs: DRAFT_AUX_SETTINGS_NS,
          });
          return typeof off === 'function' ? off : undefined;
        } catch {
          // A conflicting declaration is handled by the drafting route; keep
          // the row loadable so the host still starts.
          return undefined;
        }
      });
    }
    if (typeof service.registerPreference !== 'function') return;
    child.effect(() => {
      try {
        const off = service.registerPreference(DRAFT_AUX_TASK.id, read);
        return typeof off === 'function' ? off : undefined;
      } catch {
        return undefined;
      }
    });
  });
  ctx.inject?.(['settings'], (child) => {
    if (typeof child.settings?.configure !== 'function') return;
    child.effect(() => {
      try {
        const off = child.settings.configure({ auto: false }, ctx.fiber);
        return typeof off === 'function' ? off : undefined;
      } catch {
        return undefined;
      }
    });
  });
}
