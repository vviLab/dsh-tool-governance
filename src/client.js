/**
 * Settings-page panel for dsh-tool-governance.
 *
 * Loaded by the Host as one browser module: no build step, no dependencies
 * beyond the host-provided `react`. All requests go to the plugin's own
 * same-origin prefix route.
 */
window.__ModuleLoader__.load({
  id: 'dsh-tool-governance',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const API = '/api/plugins/tool-governance'
    const SECTION_ID = 'tool-governance'

    /**
     * Differences the summary editor would persist for one preset.
     *
     * `saved` is the table last read from or written to the host; comparing
     * against it (not the factory text) is what makes an untouched override
     * "clean" and a cleared override "dirty". Only names in `names` are
     * considered, so other presets' entries are never submitted.
     * @param {string[]} names - deferred tool names of the active preset.
     * @param {Record<string,string>} drafts - local edits by tool name.
     * @param {Record<string,string>} overrides - local copy of the saved table.
     * @param {Record<string,string>} saved - last persisted table (all presets).
     * @param {(name: string) => string} factoryText - factory summary lookup.
     * @returns {{ entries: Record<string,string>, remove: string[] }} host request body.
     */
    function summarySavePlan(names, drafts, overrides, saved, factoryText) {
      const entries = {}
      const remove = []
      for (const name of names) {
        const factory = String(factoryText(name) ?? '').trim()
        const current = String(drafts[name] ?? overrides[name] ?? factory).trim()
        const base = String(saved[name] ?? factory).trim()
        if (current === base) continue
        if (current.length === 0 || current === factory) remove.push(name)
        else entries[name] = current
      }
      return { entries, remove }
    }

    /**
     * Fallback tier table, used only when an older host omits `plan.tiers`.
     * The host's numbers always win; this keeps the control rendering.
     */
    const FALLBACK_TIERS = [
      { id: 'compact', label: '紧凑', max: 14, batch: 24, maxTokens: 1200, descriptionChars: 600 },
      { id: 'standard', label: '标准', max: 30, batch: 24, maxTokens: 1600, descriptionChars: 900 },
      { id: 'detailed', label: '详细', max: 90, batch: 12, maxTokens: 3200, descriptionChars: 1200 },
    ]

    /** Resolve the tier table, the active tier and its numbers from a draft plan. */
    function summaryTierPlan(plan) {
      const tiers = Array.isArray(plan?.tiers) && plan.tiers.length > 0 ? plan.tiers : FALLBACK_TIERS
      const active = tiers.some(spec => spec.id === plan?.lengthTier) ? plan.lengthTier : 'standard'
      const spec = tiers.find(item => item.id === active) ?? FALLBACK_TIERS[1]
      return { tiers, active, spec }
    }

    /** Human label for the route a reset actually fell back to. */
    function draftRouteLabel(source) {
      if (source === 'profile') return '跟随 Profile 默认模型'
      if (source === 'config') return '跟随插件配置'
      if (source === 'saved') return '面板保存的模型'
      return '暂无可用的起草模型'
    }

    /** Length in Unicode code points (a surrogate pair counts once). */
    function codePointLength(text) {
      return Array.from(String(text)).length
    }

    /** Truncate to `max` code points without splitting a surrogate pair. */
    function truncateCodePoints(text, max) {
      const chars = Array.from(String(text))
      return chars.length <= max ? String(text) : chars.slice(0, max).join('')
    }

    /**
     * Which governance sub-view is visible. The policy pane has no height
     * cap, so unlike the summary pane it must be explicitly hidden: leaving
     * it in flow made the tab switch look broken because the summary editor
     * was pushed below the still-visible tool list.
     * @param {'policy'|'summaries'} pane - pane being rendered.
     * @param {'policy'|'summaries'} subTab - active sub-view.
     * @returns {{ display: 'flex'|'none' }} inline style for the pane.
     */
    function paneStyle(pane, subTab) {
      return { display: subTab === pane ? 'flex' : 'none' }
    }

    /**
     * Roving keyboard navigation for a tablist (ARIA Authoring Practices).
     *
     * Home/End jump to the ends and the arrow keys wrap; selecting a tab also
     * moves focus to it, so a keyboard user's focus never stays on a tab that
     * is no longer the active one.
     * @param {string[]} ids - tab ids in visual order.
     * @param {string} activeId - the currently selected tab id.
     * @param {(id: string) => void} onSelect - selects one tab id.
     * @returns {(event: KeyboardEvent) => void} keydown handler for the tablist.
     */
    function tablistKeyHandler(ids, activeId, onSelect) {
      return event => {
        const key = event?.key
        if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') return
        event.preventDefault?.()
        const current = Math.max(0, ids.indexOf(activeId))
        const next = key === 'Home'
          ? 0
          : key === 'End'
            ? ids.length - 1
            : key === 'ArrowRight'
              ? (current + 1) % ids.length
              : (current - 1 + ids.length) % ids.length
        const nextId = ids[next]
        if (nextId === undefined) return
        onSelect(nextId)
        if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
          document.getElementById(`dsh-tg-tab-${nextId}`)?.focus?.()
        }
      }
    }

    /** Whether the editor holds a change the host has not stored yet. */
    function summaryDirty(names, drafts, overrides, saved, factoryText) {
      const plan = summarySavePlan(names, drafts, overrides, saved, factoryText)
      return Object.keys(plan.entries).length > 0 || plan.remove.length > 0
    }

    /**
     * Differences the cluster-hint editor would persist for one preset.
     * @param {string[]} clusterIds - deferred cluster ids of the active preset.
     * @param {Record<string,string>} drafts - local cluster hint edits.
     * @param {Record<string,string>} overrides - local copy of the saved cluster hints.
     * @param {Record<string,string>} saved - last persisted cluster hints.
     * @param {(id: string) => string} defaultHintOf - built-in default hint lookup.
     * @returns {{ clusters: Record<string,string>, removeClusters: string[] }} host request fields.
     */
    function clusterHintSavePlan(clusterIds, drafts, overrides, saved, defaultHintOf) {
      const clusters = {}
      const removeClusters = []
      for (const id of clusterIds) {
        const def = String(defaultHintOf(id) ?? '').trim()
        const current = String(drafts[id] ?? overrides[id] ?? def).trim()
        const hasSaved = typeof saved[id] === 'string' && saved[id].trim().length > 0
        const base = String(saved[id] ?? def).trim()
        if (current === base) continue
        if (current.length === 0 || current === def) {
          // Only emit a removal when disk actually holds a saved override;
          // clearing an untouched built-in cluster input is a no-op on disk.
          if (hasSaved) removeClusters.push(id)
        } else {
          clusters[id] = current
        }
      }
      return { clusters, removeClusters }
    }

      /** Whether any cluster hint differs from the saved host table. */
      function clusterHintDirty(clusterIds, drafts, overrides, saved, defaultHintOf) {
        const plan = clusterHintSavePlan(clusterIds, drafts, overrides, saved, defaultHintOf)
        return Object.keys(plan.clusters).length > 0 || plan.removeClusters.length > 0
      }

      /**
       * Slim-draft rows of one preset that carry an unsaved edit.
       *
       * Draft text only becomes a change once it differs from the saved table;
       * the caller passes already-normalized (trimmed) values on both sides so
       * a trailing-space edit is not reported as dirty.
       * @param {Record<string, string>} drafts - local edits of one preset.
       * @param {(name: string) => string} savedTextOf - saved description lookup.
       * @param {string[]} [names] - candidate tool names; defaults to every draft key.
       * @returns {string[]} names whose draft differs from the saved text.
       */
      function slimDirtyNames(drafts, savedTextOf, names) {
        const candidates = Array.isArray(names) ? names : Object.keys(drafts ?? {})
        return candidates.filter(name => {
          if (!Object.hasOwn(drafts ?? {}, name)) return false
          const draft = String(drafts[name] ?? '').trim()
          const saved = String(savedTextOf(name) ?? '').trim()
          return draft !== saved
        })
      }

    /** The state a row would have if the draft were saved. */
    function effectiveState(row, tools) {
      if (tools === undefined || tools === null) {
        if (row.upstream === true) {
          return row.state === 'disabled' ? 'disabled' : 'resident'
        }
        return row.state
      }
      if (row.upstream === true) {
        return tools?.[row.name] === 'disabled' ? 'disabled' : 'resident'
      }
      return tools?.[row.name] ?? 'resident'
    }

    /**
     * Metrics of a whole preset (saved state when `tools` is omitted).
     *
     * Upstream-managed tools are counted separately: they are not part of the
     * resident character budget and only "disabled" is meaningful for them.
     */
    /** Soft cap for resident tool count in governance mode (sparse/lightweight model guidance). */
    const SPARSE_MODEL_RESIDENT_SOFT_CAP = 20

    function draftMetrics(rows, tools) {
      let residentChars = 0
      let residentCount = 0
      let slimCount = 0
      let slimSavedChars = 0
      let activeTotalCount = 0
      let totalChars = 0
      let deferredCount = 0
      let disabledCount = 0
      let upstreamCount = 0
      let upstreamChars = 0
      for (const row of rows) {
        if (row.stale) continue
        const state = effectiveState(row, tools)
        if (row.upstream === true) {
          if (state === 'disabled') disabledCount += 1
          else {
            upstreamCount += 1
            upstreamChars += row.chars
          }
          continue
        }
        activeTotalCount += 1
        totalChars += row.chars
        if (state === 'deferred') deferredCount += 1
        else if (state === 'disabled') disabledCount += 1
        else {
          residentCount += 1
          const saved = state === 'slim' && row.slimStatus === 'ready' && typeof row.slimSavedChars === 'number'
            ? Math.max(0, row.slimSavedChars)
            : 0
          if (state === 'slim' && row.slimStatus === 'ready') slimCount += 1
          slimSavedChars += saved
          residentChars += Math.max(0, row.chars - saved)
        }
      }
      const netSaving = totalChars > 0 ? Math.max(0, 1 - residentChars / totalChars) : 0
      return {
        residentChars,
        residentCount,
        slimCount,
        slimSavedChars,
        activeTotalCount,
        totalChars,
        // draftMetrics covers already-resident rows only, so the governed budget
        // and the whole budget coincide here; the field exists so both callers
        // can read one name.
        budgetChars: totalChars,
        deferredCount,
        disabledCount,
        upstreamCount,
        upstreamChars,
        netSaving,
      }
    }

    /**
     * Full budget breakdown of one preset, for the analytics view.
     *
     * `draftMetrics` answers "what would this save?" for the governance form;
     * the analytics view must also cover passthrough / preset-only presets and
     * charge the catalog's own text against the saving. Rules:
     * - passthrough ignores stored per-tool states entirely;
     * - preset-only keeps `presetOwn ∪ keep ∪ keepPrefixes` and blocks the rest;
     * - governance applies the draft tri-state;
     * - upstream-managed rows are never resident and count as their own band.
     * `catalogChars` is the saved catalog text: an unsaved draft cannot know
     * the text the host would build, so the tile says "saved" explicitly.
     * @param {object} preset - one `/state` preset entry.
     * @param {{mode: string, tools: Record<string,string>, keep: string[], keepPrefixes: string[]}} [draft] - edited draft.
     * @returns {{mode: string, residentChars: number, catalogChars: number, deferredChars: number, disabledChars: number, upstreamChars: number, totalChars: number, deferredCount: number, disabledCount: number, upstreamCount: number, netSaving: number, trueSaving: number}} breakdown.
     */
    function presetStats(preset, draft) {
      const mode = draft?.mode ?? preset?.mode ?? 'passthrough'
      const rows = preset?.rows ?? []
      let residentChars = 0
      let residentCount = 0
      let slimCount = 0
      let slimSavedChars = 0
      let activeTotalCount = 0
      let deferredChars = 0
      let disabledChars = 0
      let upstreamChars = 0
      let deferredCount = 0
      let disabledCount = 0
      let upstreamCount = 0

      if (mode === 'passthrough') {
        for (const row of rows) {
          if (row.stale) continue
          if (row.upstream) {
            upstreamCount += 1
            upstreamChars += row.chars
          } else {
            activeTotalCount += 1
            residentCount += 1
            residentChars += row.chars
          }
        }
      } else if (mode === 'preset-only') {
        const kept = new Set(preset?.presetOwn ?? [])
        for (const name of draft?.keep ?? preset?.keep ?? []) kept.add(name)
        const prefixes = (draft?.keepPrefixes ?? preset?.keepPrefixes ?? [])
          .filter(prefix => typeof prefix === 'string' && prefix.length > 0)
        for (const row of rows) {
          if (row.stale) continue
          if (!row.upstream) activeTotalCount += 1
          // Reserved and Agent-own-layer tools cannot be blocked by this layer;
          // count them as resident, never as a successful disable.
          if (row.reserved || row.exempt) {
            if (!row.upstream) residentCount += 1
            residentChars += row.chars
            continue
          }
          // Upstream-managed rows follow the host: `presetOnlySets` denies them
          // like any other global name outside the preset view and keep-list.
          const isKept = kept.has(row.name) || prefixes.some(prefix => row.name.startsWith(prefix))
          if (isKept) {
            if (!row.upstream) residentCount += 1
            residentChars += row.chars
          } else {
            disabledCount += 1
            disabledChars += row.chars
          }
        }
      } else {
        for (const row of rows) {
          if (row.stale) continue
          const state = effectiveState(row, draft?.tools)
          if (row.upstream) {
            if (state === 'disabled') {
              disabledCount += 1
              disabledChars += row.chars
            } else {
              upstreamCount += 1
              upstreamChars += row.chars
            }
            continue
          }
          activeTotalCount += 1
          if (state === 'deferred') {
            deferredCount += 1
            deferredChars += row.chars
          } else if (state === 'disabled') {
            disabledCount += 1
            disabledChars += row.chars
          } else {
            residentCount += 1
            const saved = state === 'slim' && row.slimStatus === 'ready' && typeof row.slimSavedChars === 'number'
              ? Math.max(0, row.slimSavedChars)
              : 0
            if (state === 'slim' && row.slimStatus === 'ready') slimCount += 1
            slimSavedChars += saved
            residentChars += Math.max(0, row.chars - saved)
          }
        }
      }

      const catalogChars = mode === 'governance' && deferredCount > 0 ? (preset?.catalog?.chars ?? 0) : 0
      const totalChars = residentChars + slimSavedChars + deferredChars + disabledChars
      const netSaving = totalChars > 0 ? Math.max(0, 1 - residentChars / totalChars) : 0
      // `totalChars` is the governed budget (it excludes upstream-managed tools
      // this layer cannot crop), which is the same basis as `netSaving`. The
      // stacked bar used to divide by a wider total, so the two percentages
      // described different populations; the bar now reports `budgetChars` and
      // names the upstream part separately.
      const trueSaving = totalChars > 0 ? Math.max(0, 1 - (residentChars + catalogChars) / totalChars) : 0
      return {
        mode,
        residentChars,
        residentCount,
        slimCount,
        slimSavedChars,
        activeTotalCount,
        catalogChars,
        deferredChars,
        disabledChars,
        upstreamChars,
        totalChars,
        // The stacked bar divides by the whole sampled budget; the KPI divides
        // by the governed part. Both numbers are published so neither view has
        // to guess a denominator.
        budgetChars: totalChars + upstreamChars,
        deferredCount,
        disabledCount,
        upstreamCount,
        netSaving,
        trueSaving,
      }
    }

    /**
     * Which global tools remain restricted in `preset-only` mode.
     *
     * `keepPrefixes` must be expanded before counting; the previous formula
     * subtracted only `presetOwn + keep`, so a prefix whitelist always
     * over-reported the blocked set. A name can be covered by several rules at
     * once and is counted once.
     */
    function presetOnlyBlocked(rows, presetOwn, draft) {
      // Stale rows no longer exist in the registry, so blocking them would overstate the cut.
      // Upstream-managed rows are counted like the host counts them: `presetOnlySets`
      // denies every global name outside the preset view and the keep-list, and an
      // upstream-gated tool is such a name — its gate opening later does not bring it
      // back while this mask stands. Reserved and own-layer rows cannot be blocked.
      const restrictable = rows.filter(row => !row.reserved && !row.exempt && !row.stale)
      const kept = new Set(presetOwn ?? [])
      for (const name of draft?.keep ?? []) kept.add(name)
      const prefixes = (draft?.keepPrefixes ?? []).filter(prefix => typeof prefix === 'string' && prefix.length > 0)
      for (const row of restrictable) {
        if (prefixes.some(prefix => row.name.startsWith(prefix))) kept.add(row.name)
      }
      const blocked = restrictable.filter(row => !kept.has(row.name))
      return { total: restrictable.length, keptCount: restrictable.length - blocked.length, blocked }
    }

    /** Tools the summary editor renders: saved deferred set, no upstream rows. */
    function deferredRowsOf(rows) {
      return rows.filter(row => row.state === 'deferred' && !row.upstream && !row.stale)
    }

    /**
     * Modes the initialization wizard proposes for the built-in presets.
     *
     * Anything else (another built-in such as `cordis`, or a custom preset
     * with its own minimal prompt or loader) stays passthrough: the wizard is
     * a conservative first pass, and a preset it does not understand must not
     * be cropped on a guess.
     */
    const RECOMMENDED_MODES = {
      standard: 'governance',
      'claude-code': 'governance',
      ptc: 'governance',
      minimal: 'preset-only',
    }

    /** Definition size above which the low-sample fallback defers a tool. */
    const RECOMMENDED_DEFERRED_CHARS = 300

    /** Minimum visible-session sample required before frequency drives recommendations. */
    const RECOMMENDED_MIN_VISIBLE_SESSIONS = 3

    /** Minimum usage rate (callSessions / visibleSessions) that stays resident when sampled. */
    const RECOMMENDED_RESIDENT_MIN_RATE = 0.2

    /**
     * Decide whether one eligible tool row should be recommended as `deferred`.
     *
     * Shared by both the initialization wizard (`recommendedPolicy`) and the
     * regular governance panel's 「套用推荐」 action so both entry points apply
     * the exact same v2.0.0 frequency-first + low-sample fallback rule.
     */
    function shouldRecommendDefer(row) {
      const visibleSessions = typeof row?.visibleSessions === 'number' && Number.isFinite(row.visibleSessions)
        ? row.visibleSessions
        : null
      if (visibleSessions !== null && visibleSessions >= RECOMMENDED_MIN_VISIBLE_SESSIONS) {
        const rate = typeof row.rate === 'number' && Number.isFinite(row.rate) ? row.rate : 0
        return rate < RECOMMENDED_RESIDENT_MIN_RATE
      }
      return (row?.chars ?? 0) >= RECOMMENDED_DEFERRED_CHARS
    }

    /**
     * The wizard's default policy for one preset.
     *
     * When history has enough samples (`visibleSessions >= 3`), usage frequency
     * drives the decision: high-frequency tools (`rate >= 0.2`) stay resident to
     * avoid extra load hops, while low-frequency tools (`rate < 0.2`, including
     * short `< 300` char tools) are deferred to reduce tool-selection noise for
     * sparse/lightweight models. When samples are missing or `< 3`, fall back to
     * the conservative `chars >= 300` baseline. Reserved, exempt, upstream-managed
     * and stale rows are always skipped.
     * @param {object} preset - one `/state` preset entry.
     * @returns {{ mode: string, tools: Record<string,string> }} policy draft.
     */
    function recommendedPolicy(preset) {
      if (preset?.recommendPassthrough === true) return { mode: 'passthrough', tools: {} }
      const mode = RECOMMENDED_MODES[preset?.id] ?? 'passthrough'
      if (mode !== 'governance') return { mode, tools: {} }
      const tools = {}
      for (const row of preset?.rows ?? []) {
        if (row.reserved === true || row.exempt === true || row.conflictLoader === true || row.upstream === true || row.stale === true) continue
        if (shouldRecommendDefer(row)) tools[row.name] = 'deferred'
      }
      return { mode, tools }
    }

    /**
     * Body for `POST /initialize`: one entry per preset that leaves
     * passthrough, so an all-passthrough decision is the empty object the
     * host documents as "explicitly no cropping, but initialized".
     * @param {object[]} presets - presets in `/state` order.
     * @param {(preset: object) => {mode: string, tools?: Record<string,string>}} draftOf - wizard draft lookup.
     * @returns {{ presets: Record<string, object> }} request body.
     */
    function initializePayload(presets, draftOf) {
      const out = {}
      for (const preset of presets ?? []) {
        const draft = draftOf(preset)
        if (draft === undefined || draft.mode === 'passthrough') continue
        const entry = draft.mode === 'preset-only'
          ? { mode: 'preset-only' }
          : { mode: 'governance', tools: { ...(draft.tools ?? {}) } }
        // Re-entry must not silently reset the configured scope: writing a
        // batch without it would drop `all` back to `fork-only`.
        // The field stays valid on every mode (§2.8), so a `preset-only`
        // record keeps the scope a later switch back to `governance` reuses.
        if (SUBAGENT_SCOPES[draft.subagents] !== undefined) {
          entry.subagents = draft.subagents
        }
        // Re-entry prefills these from the saved policy; dropping them here
        // would silently widen the deny set on save.
        if ((draft.keep ?? []).length > 0) entry.keep = [...draft.keep]
        if ((draft.keepPrefixes ?? []).length > 0) entry.keepPrefixes = [...draft.keepPrefixes]
        out[preset.id] = entry
      }
      return { presets: out }
    }

    // Underlying `mode` keeps the host's three-value enum. The UI only shows
    // two top-level states (直通 / 治理) and a secondary strategy inside
    // governance (v1.32); these labels name the saved enum in lists/tables.
    const MODE_LABELS = {
      passthrough: '关闭',
      governance: '按需加载',
      'preset-only': '仅自带工具',
    }
    const TOP_MODE_LABELS = {
      passthrough: '关闭',
      governance: '开启',
    }
    const STRATEGY_LABELS = {
      governance: '按需加载（常用常驻，其余按需展开）',
      'preset-only': '仅自带工具（禁用其余扩展工具）',
    }
    // Governance scope over subagents (`fork-only` default, or `all`).
    const SUBAGENT_SCOPES = {
      'fork-only': '含分叉子代理',
      all: '含全部子代理',
    }
    const SUBAGENT_HINTS = {
      'fork-only': '主会话与分叉子代理共用策略以保缓存；独立子代理不受限。',
      all: '主会话与所有子代理共用本页策略，独立子代理也会按需加载并受禁用限制。',
    }
    // Built-in preset ids stay the technical key for API paths and storage;
    // the Chinese UI shows a localized name instead of the id.
    const PRESET_DISPLAY_NAMES = {
      standard: '标准模式',
      ptc: 'PTC 模式',
      minimal: '极简模式',
      cordis: '创造模式',
    }

    /** Chinese display name for a preset; custom presets keep their own name. */
    function presetLabel(preset) {
      if (preset === undefined || preset === null) return ''
      return PRESET_DISPLAY_NAMES[preset.id] ?? preset.name ?? preset.id
    }
    const MODE_HINTS = {
      passthrough: '已关闭：全量加载所有工具，不做精简。',
      governance: '按需加载：常驻 / 按需 / 禁用三态；按需工具只增不减，作用范围由子代理选项决定。',
      'preset-only': '仅保留预设自带工具与白名单，其余扩展工具对主会话与子代理一律禁用。',
    }

    /**
     * Whether this preset's scope can enumerate its own tools.
     *
     * PTC roots cannot expose the preset-owned bindings, so `preset-only`
     * would silently degrade to no cropping. This is a capability check, not
     * a hard-coded preset id: `presetUnsupported` / `view: 'ptc'` are the
     * host's own signals for an unusable scope view.
     */
    function presetCanIsolate(preset) {
      if (preset === undefined || preset === null) return false
      if (preset.view === 'ptc') return false
      return preset.presetUnsupported !== true
    }

    /**
     * Governance strategy a preset returns to when it leaves passthrough.
     *
     * Prefer the saved governance/tri-state mode; when the preset is saved as
     * passthrough, use its conservative recommendation (so `minimal` comes
     * back as preset-only) and otherwise on-demand disclosure.
     */
    function defaultGovStrategy(preset) {
      if (preset === undefined || preset === null) return 'governance'
      if (preset.mode === 'governance' || preset.mode === 'preset-only') return preset.mode
      const recommended = RECOMMENDED_MODES[preset.id]
      return recommended === 'governance' || recommended === 'preset-only' ? recommended : 'governance'
    }
    const STATE_LABELS = {
      resident: '常驻',
      slim: '精简',
      deferred: '按需',
      disabled: '禁用',
    }
    /**
     * Status-filter option labels, shared by the dropdown and the empty state
     * so the guidance can only name options that actually exist.
     */
    const FILTER_LABELS = {
      all: '全部',
      resident: '常驻',
      slim: '精简',
      deferred: '按需',
      disabled: '禁用',
      configured: '已配置',
    }
    /**
     * Slim-view filter options. The empty state quotes these exact labels, so a
     * user is never sent looking for an option the dropdown does not offer.
     */
    /** Tab ids in visual order, shared by the ARIA wiring and the key handler. */
    const TOP_TAB_IDS = ['config', 'stats']
    const SUB_TAB_IDS = ['policy', 'slim', 'summaries']

    const SLIM_FILTER_LABELS = {
      all: '全部',
      pending: '待补齐',
      recommend: '可精简',
      ready: '已有文案',
      stale: '已陈旧',
    }
    const TOKEN = {
      text: 'var(--dsw-alias-label-primary, #1f2328)',
      sub: 'var(--dsw-alias-label-secondary, #57606a)',
      muted: 'var(--dsw-alias-label-tertiary, #6e7781)',
      bg: 'var(--dsw-alias-bg-layer-1, #ffffff)',
      bg2: 'var(--dsw-alias-bg-layer-2, #f6f8fa)',
      border: 'var(--dsw-alias-border-l1, #d0d7de)',
      border2: 'var(--dsw-alias-border-l2, #eaeef2)',
      brand: 'var(--dsw-alias-brand-primary, #0969da)',
      hover: 'var(--dsw-alias-interactive-bg-hover, rgba(9,105,218,0.08))',
      // Text-grade tones. One value cannot serve both themes: the host publishes
      // `state-warn-label` as amber-600 (2.79:1 on white, 5.62:1 on the dark
      // panel) and publishes no success text token at all. Each tone is a
      // theme-scoped custom property declared in PANEL_CSS, and both theme
      // values clear WCAG AA 4.5:1:
      //   ok    light #15803d 5.02:1 on white / dark green-400 8.03:1
      //   warn  light #b45309 5.02:1 on white / dark amber-400 8.21:1
      //   error light #cf222e 5.36:1 on white / dark red-400   5.40:1
      // Host `*-primary` fills stay reserved for dots, bars and swatches.
      warn: 'var(--dsh-tg-tone-warn, #b45309)',
      error: 'var(--dsh-tg-tone-error, #cf222e)',
      ok: 'var(--dsh-tg-tone-ok, #15803d)',
      /** Fill-grade tones for dots, bars and swatches. */
      warnFill: 'var(--dsw-alias-state-warn-primary, #f59e0b)',
      okFill: 'var(--dsw-alias-state-success-primary, #22c55e)',
    }

    // Pseudo-states (hover / focus-visible / disabled) cannot be expressed as
    // inline styles. One scoped stylesheet carries them; every selector stays
    // under the `dsh-tg-` prefix so nothing leaks into the host settings page.
    const PANEL_CSS = `
/* Theme-scoped text tones (see TOKEN.*). The host has no success text token and
   its warn text token fails AA on the light surface, so both themes get an
   explicit value here; scoped to the panel root so nothing leaks outward. */
/* The panel is a fixed-width column inside the host settings page (824px panel,
   ~564px of usable content), so viewport media queries never fired. Width
   decisions therefore key off this element's own inline size. */
[data-tg-scope]{container-type:inline-size;container-name:tg;--dsh-tg-tone-ok:#15803d;--dsh-tg-tone-warn:#b45309;--dsh-tg-tone-error:#cf222e}
body[data-ds-dark-theme] [data-tg-scope]{--dsh-tg-tone-ok:var(--dsw-static-green-400,#4ed17e);--dsh-tg-tone-warn:var(--dsw-static-amber-400,#f7ad31);--dsh-tg-tone-error:var(--dsw-static-red-400,#ff6363)}
/* Secondary surface: the host sets bg-layer-1 and bg-layer-2 to the same white in
   the light theme, so headers, strips and hover states had no visible layer. The
   light value takes the first tinted neutral; the dark value takes layer-3, which
   is lighter than the panel and therefore still reads as raised. */
[data-tg-scope]{--dsh-tg-surface-2:var(--dsw-static-neutral-bluish-60,#f5f6f7)}
body[data-ds-dark-theme] [data-tg-scope]{--dsh-tg-surface-2:var(--dsw-alias-bg-layer-3,#38383c)}
.dsh-tg-btn{border:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:6px;padding:4px 10px;font-size:12px;line-height:1.4;cursor:pointer;transition:background .12s ease,border-color .12s ease}
@media (hover:hover){.dsh-tg-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08));border-color:var(--dsw-alias-brand-primary,#0969da)}}
.dsh-tg-btn:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:1px}
.dsh-tg-btn:disabled{opacity:.5;cursor:not-allowed}
.dsh-tg-btn-primary{border-color:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#0969da));background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#0969da));color:var(--dsw-alias-label-primary-foreground,#fff)}
@media (hover:hover){.dsh-tg-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill,#0969da))}}
/* Level 2: a compact segmented control inside a tinted track, so it reads as
   a child view of the active top tab instead of repeating the top tab shape. */
.dsh-tg-subtabs{display:inline-flex;align-self:flex-start;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-subtab{display:inline-flex;align-items:center;gap:6px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);padding:3px 10px;font-size:12px;line-height:1.5;font-weight:500;cursor:pointer;white-space:nowrap}
.dsh-tg-subtab:hover{color:var(--dsw-alias-label-primary,#1f2328);background:var(--dsw-alias-bg-layer-1,#fff)}
.dsh-tg-subtab[aria-selected="true"]{border-color:var(--dsw-alias-border-l1,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-brand-primary,#0969da);font-weight:600}
.dsh-tg-alert-close{border:none;background:transparent;color:inherit;opacity:.7;font-size:15px;line-height:1;padding:1px 4px;border-radius:4px;cursor:pointer;flex-shrink:0}
.dsh-tg-alert-close:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08))}
.dsh-tg-alert-close:focus-visible{outline:1px solid currentColor;outline-offset:1px}
.dsh-tg-dirty-dot{width:7px;height:7px;border-radius:999px;background:var(--dsw-alias-state-warn-primary,#9a6700);display:inline-block;flex-shrink:0}
.dsh-tg-pane{flex-direction:column;gap:14px;min-width:0}
.dsh-tg-kpi-delta{font-size:10px;color:var(--dsw-alias-state-warn-label,#b45309);font-variant-numeric:tabular-nums}
.dsh-tg-input,.dsh-tg-select,.dsh-tg-textarea{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:6px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;padding:4px 8px;min-width:0}
.dsh-tg-input:focus-visible,.dsh-tg-select:focus-visible,.dsh-tg-textarea:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:0}
.dsh-tg-textarea{width:100%;resize:vertical;line-height:1.45;min-height:46px;font-family:inherit}
.dsh-tg-toolbar{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;min-width:0}
.dsh-tg-toolbar .dsh-tg-btn{padding:4px 8px;flex-shrink:0;white-space:nowrap}
.dsh-tg-toolbar .dsh-tg-select{flex-shrink:0;max-width:128px;padding:4px 6px}

.dsh-tg-search-wrap{position:relative;flex:1 1 100px;min-width:96px;display:flex;align-items:center}
.dsh-tg-search-input{width:100%;padding-right:24px}
.dsh-tg-search-clear{position:absolute;right:4px;border:none;background:transparent;color:var(--dsw-alias-label-tertiary,#6e7781);cursor:pointer;font-size:14px;line-height:1;padding:2px 5px;border-radius:4px}
.dsh-tg-search-clear:hover{color:var(--dsw-alias-label-primary,#1f2328);background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08))}
.dsh-tg-search-clear:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:0}
.dsh-tg-config-strip{display:flex;align-items:center;justify-content:space-between;gap:7px 12px;flex-wrap:wrap;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));font-size:11px;color:var(--dsw-alias-label-secondary,#57606a)}
.dsh-tg-field-atom{display:inline-flex;align-items:center;gap:6px;flex-wrap:nowrap;white-space:nowrap;min-width:0;max-width:100%}
.dsh-tg-slim-row{display:grid;grid-template-columns:minmax(110px,168px) minmax(0,1fr) 90px 78px 112px;align-items:center;gap:6px 8px;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);cursor:pointer}
.dsh-tg-slim-row:hover{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-slim-row.is-expanded{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-sum-row{display:grid;grid-template-columns:minmax(110px,168px) minmax(0,1fr) 94px 108px;align-items:center;gap:6px 8px;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);cursor:pointer}
.dsh-tg-sum-row:hover{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-sum-row.is-expanded{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-slim-row.dsh-tg-tool-head,.dsh-tg-sum-row.dsh-tg-tool-head{cursor:default;border-top:1px solid var(--dsw-alias-border-l1,#d0d7de)}
.dsh-tg-preview-line{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dsh-tg-preview-line.is-empty{color:var(--dsw-alias-label-tertiary,#6e7781);font-style:italic}
.dsh-tg-inline-editor{padding:8px 12px 10px 18px;border-top:1px dashed var(--dsw-alias-border-l2,#eaeef2);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));display:flex;flex-direction:column;gap:6px}
.dsh-tg-row-actions{display:inline-flex;align-items:center;justify-content:flex-end;gap:4px;white-space:nowrap}
.dsh-tg-cluster-hint-inline{padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));display:flex;align-items:center;gap:8px;font-size:11px;flex-wrap:wrap}
.dsh-tg-cluster-hint-inline .dsh-tg-input{flex:1 1 180px;height:26px;padding:2px 8px}
.dsh-tg-cluster-list{display:flex;flex-direction:column;gap:8px}
.dsh-tg-cluster{border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;overflow:hidden}
.dsh-tg-cluster-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));flex-wrap:wrap}
.dsh-tg-cluster-toggle{display:inline-flex;align-items:center;gap:6px;border:none;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);padding:2px 4px;font-size:12px;font-weight:600;text-align:left;cursor:pointer}
.dsh-tg-cluster-toggle:hover{color:var(--dsw-alias-brand-primary,#0969da)}
.dsh-tg-tool{display:grid;grid-template-columns:minmax(0,1fr) 56px 56px 86px 164px;align-items:center;gap:6px 8px;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2)}
.dsh-tg-tool:hover{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-tool-head{position:sticky;top:6px;z-index:16;border:1px solid var(--dsw-alias-border-l1,#d0d7de);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding-top:6px;padding-bottom:6px;border-radius:8px;box-shadow:var(--dsw-elevation-panel,0 6px 18px rgba(0,0,0,.18))}
.dsh-tg-tool-head:hover{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-col-head{font-size:11px;color:var(--dsw-alias-label-tertiary,#6e7781);white-space:nowrap;cursor:help}
.dsh-tg-tool-name-cell{display:flex;align-items:center;gap:6px;min-width:0}
.dsh-tg-tool-name{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:0 1 auto;min-width:0}
.dsh-tg-tool-badges{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px;min-width:0;overflow:visible}
.dsh-tg-num{font-size:11px;color:var(--dsw-alias-label-tertiary,#6e7781);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.dsh-tg-seg{display:inline-flex;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:6px;overflow:hidden;justify-self:end}
.dsh-tg-seg-btn{border:none;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font-size:11px;padding:3px 7px;cursor:pointer;white-space:nowrap}
@media (hover:hover){.dsh-tg-seg-btn:hover:not(:disabled){background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));color:var(--dsw-alias-label-primary,#1f2328)}}
.dsh-tg-seg-btn[aria-pressed="true"]{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#0969da));color:var(--dsw-alias-label-primary-foreground,#fff);font-weight:600}
.dsh-tg-seg-btn:disabled{opacity:.45;cursor:not-allowed}
.dsh-tg-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.dsh-tg-chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--dsw-alias-border-l1,#d0d7de);border-radius:999px;padding:1px 8px;font-size:11px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-chip-rm{border:none;background:transparent;color:var(--dsw-alias-label-tertiary,#6e7781);cursor:pointer;padding:0 2px;font-size:12px;line-height:1}
.dsh-tg-chip-rm:hover{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsh-tg-summary-item{border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);padding-top:8px;display:flex;flex-direction:column;gap:4px}
.dsh-tg-cluster-summary{border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;overflow:hidden;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);min-width:0}
.dsh-tg-cluster-summary-head{width:100%;border:0;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:8px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;text-align:left;color:var(--dsw-alias-label-primary,#1f2328);font:inherit}
.dsh-tg-cluster-summary-head:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08))}
.dsh-tg-cluster-summary-body{padding:10px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-1,#fff);min-width:0}
.dsh-tg-cluster-hint{padding:8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,#eaeef2);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));display:flex;flex-direction:column;gap:5px;min-width:0}
.dsh-tg-details{border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:6px;padding:6px 10px;font-size:11px;color:var(--dsw-alias-label-tertiary,#6e7781)}
.dsh-tg-details summary{cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;list-style:none}
.dsh-tg-details summary::-webkit-details-marker{display:none}
.dsh-tg-details-title{display:inline-flex;align-items:center;gap:5px;flex:1 1 180px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-tg-details-title::before{content:'▸';display:inline-block;flex-shrink:0;transition:transform .12s ease}
.dsh-tg-details[open] .dsh-tg-details-title::before{transform:rotate(90deg)}
.dsh-tg-md{max-height:220px;overflow:auto;padding:8px 10px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:6px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-primary,#1f2328)}
.dsh-tg-md p{margin:0 0 6px}
.dsh-tg-md p:last-child,.dsh-tg-md ul:last-child{margin-bottom:0}
.dsh-tg-md ul{margin:0 0 6px;padding-left:18px}
.dsh-tg-md li{margin:0 0 3px}
.dsh-tg-md code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:4px;padding:0 3px}
.dsh-tg-md-tag{white-space:nowrap}
.dsh-tg-pre{margin:6px 0 0;padding:8px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:6px;font-size:11px;max-height:220px;overflow:auto;white-space:pre-wrap;word-break:break-word}
/* Level 1: full-width section tabs, larger type and an underline that touches
   the rule; deliberately heavier than the sub-view control below. */
.dsh-tg-top-tabs{display:flex;gap:26px;border-bottom:1px solid var(--dsw-alias-border-l2,#eaeef2);margin-bottom:2px}
.dsh-tg-top-tab{display:inline-flex;align-items:center;gap:6px;border:none;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);padding:9px 2px 10px;margin-bottom:-1px;font-size:15px;line-height:1.4;font-weight:600;letter-spacing:.2px;cursor:pointer}
.dsh-tg-top-tab:hover{color:var(--dsw-alias-label-primary,#1f2328)}
.dsh-tg-top-tab[aria-selected="true"]{color:var(--dsw-alias-brand-primary,#0969da);border-bottom-color:var(--dsw-alias-brand-primary,#0969da)}
.dsh-tg-scope-inline{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 2px 8px;border-bottom:1px solid var(--dsw-alias-border-l2,#eaeef2);flex-wrap:nowrap;min-height:34px}
.dsh-tg-scope-inline-left{display:flex;align-items:center;gap:5px;flex-wrap:nowrap;flex:1 1 auto;min-width:0}
.dsh-tg-scope-inline-left>span{flex-shrink:0;white-space:nowrap}
.dsh-tg-scope-inline-right{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;flex-shrink:0;margin-left:auto}
.dsh-tg-ghost-select{height:26px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);padding:0 4px;font-size:12px;cursor:pointer;flex:0 0 auto;max-width:190px}
@media (hover:hover){.dsh-tg-ghost-select:hover:not(:disabled){background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border-color:var(--dsw-alias-border-l1,#d0d7de)}}
.dsh-tg-ghost-select:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:1px}
.dsh-tg-ghost-select.is-preset{font-weight:600;flex:0 1 auto;min-width:80px;overflow:hidden;text-overflow:ellipsis}
.dsh-tg-status-chip{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#d0d7de);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));font-size:11px;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer;white-space:nowrap;flex-shrink:0}
@media (hover:hover){.dsh-tg-status-chip:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#0969da);color:var(--dsw-alias-label-primary,#1f2328)}}
.dsh-tg-status-chip:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:1px}
.dsh-tg-status-chip.is-on{color:var(--dsw-alias-label-primary,#1f2328)}
.dsh-tg-status-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#6e7781);opacity:.55;display:inline-block;flex-shrink:0}
.dsh-tg-status-dot.is-on{background:var(--dsw-alias-state-success-primary,#1a7f37);opacity:1}
.dsh-tg-vsep{width:1px;height:14px;background:var(--dsw-alias-border-l2,#eaeef2);flex-shrink:0}
.dsh-tg-info-tip{position:relative;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;border:1px solid var(--dsw-alias-border-l1,#d0d7de);color:var(--dsw-alias-label-tertiary,#6e7781);font-size:11px;cursor:help;flex-shrink:0}
.dsh-tg-info-tip:hover,.dsh-tg-info-tip:focus-visible{color:var(--dsw-alias-label-primary,#1f2328);border-color:var(--dsw-alias-brand-primary,#0969da)}
.dsh-tg-info-pop{position:absolute;right:0;top:calc(100% + 6px);width:248px;padding:7px 10px;border-radius:7px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border:1px solid var(--dsw-alias-border-l1,#d0d7de);color:var(--dsw-alias-label-secondary,#57606a);font-size:11px;line-height:1.45;box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.28));opacity:0;pointer-events:none;transition:opacity .14s ease;z-index:40}
.dsh-tg-info-tip:hover .dsh-tg-info-pop,.dsh-tg-info-tip:focus-visible .dsh-tg-info-pop{opacity:1}
.dsh-tg-more-wrap{position:relative}
.dsh-tg-more-menu{position:absolute;right:0;top:calc(100% + 6px);min-width:168px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border:1px solid var(--dsw-alias-border-l1,#d0d7de);border-radius:8px;padding:4px;box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.28));z-index:40;display:flex;flex-direction:column;gap:2px}
.dsh-tg-more-item{border:none;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;text-align:left;padding:6px 10px;border-radius:5px;cursor:pointer;white-space:nowrap}
@media (hover:hover){.dsh-tg-more-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08))}}
.dsh-tg-more-item:disabled{opacity:.45;cursor:not-allowed}
.dsh-tg-float-bar{position:sticky;bottom:8px;z-index:25;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:10px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border:1px solid var(--dsw-alias-border-l1,#d0d7de);box-shadow:var(--dsw-elevation-prominent,0 10px 28px rgba(0,0,0,.35));flex-wrap:wrap}
.dsh-tg-scope-static{display:inline-flex;align-items:center;height:26px;padding:0 6px;border-radius:5px;color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;white-space:nowrap}
.dsh-tg-scope-value{display:inline-flex;align-items:center;gap:4px;min-width:0}
.dsh-tg-scope-hint{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-secondary,#57606a);padding:0 2px}
.dsh-tg-subnav{display:flex;flex-direction:column;gap:8px;margin:2px 0 6px}
.dsh-tg-subnav-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.dsh-tg-subnav-metrics{display:flex;align-items:center;justify-content:space-between;gap:6px 12px;flex-wrap:wrap;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:7px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:6px 10px;line-height:1.45;min-width:0}
.dsh-tg-subnav-metrics-line{font-size:11.5px;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap}
.dsh-tg-subnav-metrics-line strong,.dsh-tg-subnav-metrics-sub strong{color:var(--dsw-alias-label-primary,#1f2328);font-variant-numeric:tabular-nums}
.dsh-tg-subnav-metrics-sub{font-size:11px;color:var(--dsw-alias-label-tertiary,#6e7781);font-variant-numeric:tabular-nums}
.dsh-tg-pill{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l1,#d0d7de);border-radius:999px;padding:1px 8px;font-size:11px;background:var(--dsw-alias-bg-layer-1,#fff)}
.dsh-tg-pill-action{font:inherit;font-size:11px;color:inherit;cursor:pointer}
@media (hover:hover){.dsh-tg-pill-action:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#0969da)}}
.dsh-tg-pill-action:disabled{cursor:not-allowed;opacity:.6}
.dsh-tg-pill-action:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary,#0969da));outline-offset:1px}
.dsh-tg-summary-strip{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:6px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:6px 10px;font-size:12px}
.dsh-tg-summary-strip strong{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#1f2328)}
.dsh-tg-linkbtn{border:none;background:transparent;color:var(--dsw-alias-brand-primary,#0969da);font-size:12px;cursor:pointer;padding:2px 4px;white-space:nowrap}
.dsh-tg-linkbtn:hover{text-decoration:underline}
.dsh-tg-stats-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px}
.dsh-tg-stat{border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:8px 10px;display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-tg-stat.accent{border-bottom:2px solid var(--dsw-alias-brand-primary,#0969da)}
.dsh-tg-stat-val{font-size:17px;font-weight:650;line-height:1.25;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#1f2328)}
.dsh-tg-stat-val.brand{color:var(--dsw-alias-brand-primary,#0969da)}
.dsh-tg-stat-label{font-size:11px;color:var(--dsw-alias-label-tertiary,#6e7781)}
.dsh-tg-table-wrap{overflow-x:auto;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px}
.dsh-tg-table{width:100%;border-collapse:collapse;font-size:12px}
.dsh-tg-table th{font-size:11px;font-weight:600;color:var(--dsw-alias-label-tertiary,#6e7781);text-align:left;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l2,#eaeef2);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));white-space:nowrap}
.dsh-tg-table td{padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l2,#eaeef2);vertical-align:middle}
.dsh-tg-table tr:last-child td{border-bottom:none}
.dsh-tg-table .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.dsh-tg-minibar{display:inline-block;width:46px;height:5px;border-radius:999px;background:var(--dsw-alias-border-l2,#eaeef2);overflow:hidden;vertical-align:middle;margin-right:5px}
.dsh-tg-minibar > span{display:block;height:100%;background:var(--dsw-alias-state-success-primary,#1a7f37)}
.dsh-tg-stack{display:flex;height:12px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-border-l2,#eaeef2)}
.dsh-tg-stack-seg{height:100%}
.dsh-tg-legend{display:flex;flex-wrap:wrap;gap:10px;font-size:11px;color:var(--dsw-alias-label-secondary,#57606a)}
.dsh-tg-legend span.sw{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px}
.dsh-tg-diag{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);padding-top:6px;margin-top:6px}
.dsh-tg-diag:first-of-type{border-top:none;padding-top:0;margin-top:0}
.dsh-tg-diag-meta{font-size:11px;color:var(--dsw-alias-label-tertiary,#6e7781)}
/* Initialization wizard: one column at the 564px settings width, no fixed
   widths, so the stepper and the scan table wrap instead of overflowing. */
.dsh-tg-wiz-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
.dsh-tg-wiz-title{font-size:15px;font-weight:600;margin:0}
.dsh-tg-wiz-sub{margin:2px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.dsh-tg-wiz-steps{display:flex;gap:6px;flex-wrap:wrap}
.dsh-tg-wiz-step{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l1,#d0d7de);border-radius:999px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-secondary,#57606a);font-size:11px;padding:3px 10px;cursor:pointer;white-space:nowrap}
.dsh-tg-wiz-step:disabled{opacity:.55;cursor:not-allowed}
.dsh-tg-wiz-step[aria-current="step"]{border-color:var(--dsw-alias-brand-primary,#0969da);color:var(--dsw-alias-brand-primary,#0969da);font-weight:600}
.dsh-tg-wiz-step[data-done="true"]{border-color:var(--dsw-alias-state-success-primary,#22c55e);color:var(--dsh-tg-tone-ok,#15803d)}
.dsh-tg-wiz-card{border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;background:var(--dsw-alias-bg-layer-1,#fff);padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-width:0}
.dsh-tg-wiz-note{border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:10px 12px;display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:0}
.dsh-tg-wiz-scan{display:grid;grid-template-columns:minmax(0,1fr) 52px 60px 60px;gap:6px 8px;align-items:center;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);font-size:12px}
.dsh-tg-wiz-scan:first-child{border-top:none}
.dsh-tg-wiz-scan-head{font-size:11px;color:var(--dsw-alias-label-tertiary,#6e7781);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border-radius:6px 6px 0 0}
.dsh-tg-wiz-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);padding-top:10px}
.dsh-tg-wiz-save{color:var(--dsh-tg-tone-ok,#15803d);font-weight:600}
.dsh-tg-wiz-tools{display:flex;flex-wrap:wrap;gap:6px}
.dsh-tg-wiz-tool{display:inline-flex;align-items:baseline;gap:4px;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:999px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:1px 8px;font-size:11px}
.dsh-tg-wiz-tool span{color:var(--dsw-alias-label-tertiary,#6e7781);font-variant-numeric:tabular-nums}
.dsh-tg-wiz-modes{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-tg-wiz-strategy{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.dsh-tg-wiz-fixed{font-size:11px;color:var(--dsw-alias-label-secondary,#57606a)}
/* Narrow tiers, keyed off the panel width. The first tier only tightens the
   fixed columns so the preview keeps a readable run of text (it used to get
   ~122px). The second tier stacks each row and keeps every number visible:
   dropping 字符/使用率 was what left users unable to judge the budget. */
@container tg (max-width:560px){
  .dsh-tg-toolbar{flex-wrap:wrap;overflow-x:visible}
  .dsh-tg-slim-row{grid-template-columns:minmax(88px,120px) minmax(0,1fr) 64px 56px 88px}
  .dsh-tg-sum-row{grid-template-columns:minmax(88px,120px) minmax(0,1fr) 72px 92px}
  .dsh-tg-tool{grid-template-columns:minmax(0,1fr) 48px 48px 64px 148px}
  .dsh-tg-stats-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
  .dsh-tg-wiz-scan{grid-template-columns:minmax(0,1fr) 52px}
  .dsh-tg-wiz-scan > .dsh-tg-hide-narrow{display:none}
}
@container tg (max-width:440px){
  .dsh-tg-tool,.dsh-tg-slim-row,.dsh-tg-sum-row{grid-template-columns:minmax(0,1fr) auto;row-gap:5px;align-items:start}
  .dsh-tg-tool > .dsh-tg-tool-name-cell,.dsh-tg-slim-row > .dsh-tg-tool-name,.dsh-tg-sum-row > .dsh-tg-tool-name{grid-column:1 / -1}
  .dsh-tg-tool > .dsh-tg-num,.dsh-tg-slim-row > .dsh-tg-num,.dsh-tg-sum-row > .dsh-tg-num{justify-self:start;text-align:left}
  .dsh-tg-tool > .dsh-tg-tool-badges{justify-content:flex-start;flex-wrap:wrap}
  .dsh-tg-tool > *:last-child,.dsh-tg-slim-row > *:last-child,.dsh-tg-sum-row > *:last-child{grid-column:1 / -1;justify-self:start}
  .dsh-tg-stats-kpis{grid-template-columns:minmax(0,1fr)}
}
`

    const styles = {
      root: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        color: TOKEN.text,
        fontSize: '13px',
        lineHeight: 1.5,
        minWidth: 0,
      },
      row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minWidth: 0 },
      spread: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', minWidth: 0 },
      title: { fontSize: '15px', fontWeight: 600, margin: 0 },
      hint: { color: TOKEN.sub, fontSize: '12px', margin: 0 },
      card: {
        border: `1px solid ${TOKEN.border}`,
        borderRadius: '8px',
        background: TOKEN.bg,
        padding: '12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        minWidth: 0,
      },
      dim: { color: TOKEN.muted, fontSize: '11px', fontVariantNumeric: 'tabular-nums' },
      badge: tone => ({
        fontSize: '10px',
        lineHeight: 1.4,
        padding: '0 5px',
        borderRadius: '999px',
        border: `1px solid ${tone}`,
        color: tone,
        whiteSpace: 'nowrap',
      }),
      alert: tone => ({
        border: `1px solid ${tone}`,
        color: tone,
        borderRadius: '6px',
        padding: '6px 8px',
        fontSize: '12px',
        background: TOKEN.bg,
      }),
    }

    function formatChars(value) {
      if (!Number.isFinite(value)) return '—'
      if (Math.abs(value) >= 10000) return `${(value / 10000).toFixed(1)} 万`
      return String(value)
    }

    function formatSavedAt(iso) {
      if (typeof iso !== 'string' || iso.trim() === '') return ''
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return iso
      const pad = n => String(n).padStart(2, '0')
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    // The catalog is Markdown-ish: intro paragraphs, then bullet lines such as
    // `- 多代理与工作流 [clusters: multi-agent]: subagent (…)`. A small renderer
    // is enough here and keeps the module dependency-free; anything it does not
    // understand stays as plain text instead of being dropped.
    function inlineMarkdown(text) {
      const parts = String(text).split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[clusters?:[^\]\n]+\])/g)
      return parts.filter(part => part !== '').map((part, index) => {
        if (part.length >= 2 && part.startsWith('`') && part.endsWith('`')) {
          return h('code', { key: index }, part.slice(1, -1))
        }
        if (part.length >= 4 && part.startsWith('**') && part.endsWith('**')) {
          return h('strong', { key: index }, part.slice(2, -2))
        }
        if (/^\[clusters?:/.test(part)) {
          return h('code', { key: index, className: 'dsh-tg-md-tag' }, part)
        }
        return part
      })
    }

    function renderMarkdown(text) {
      const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      let paragraph = []
      let items = []
      let fence = null
      const flushParagraph = () => {
        if (paragraph.length === 0) return
        blocks.push(h('p', { key: `p${blocks.length}` }, inlineMarkdown(paragraph.join(' '))))
        paragraph = []
      }
      const flushItems = () => {
        if (items.length === 0) return
        blocks.push(h('ul', { key: `ul${blocks.length}` },
          items.map((item, index) => h('li', { key: index }, inlineMarkdown(item)))))
        items = []
      }
      for (const line of lines) {
        if (/^\s*```/.test(line)) {
          if (fence === null) {
            flushParagraph()
            flushItems()
            fence = []
          } else {
            blocks.push(h('pre', { key: `pre${blocks.length}` }, fence.join('\n')))
            fence = null
          }
          continue
        }
        if (fence !== null) {
          fence.push(line)
          continue
        }
        if (line.trim() === '') {
          flushParagraph()
          flushItems()
          continue
        }
        const heading = /^(#{1,4})\s+(.+)$/.exec(line)
        if (heading) {
          flushParagraph()
          flushItems()
          blocks.push(h('div', { key: `h${blocks.length}`, style: { fontWeight: 700, margin: '2px 0 4px' } }, inlineMarkdown(heading[2])))
          continue
        }
        const bullet = /^\s*[-*+]\s+(.+)$/.exec(line)
        if (bullet) {
          flushParagraph()
          items.push(bullet[1])
          continue
        }
        flushItems()
        paragraph.push(line.trim())
      }
      flushParagraph()
      flushItems()
      if (fence !== null) blocks.push(h('pre', { key: `pre${blocks.length}` }, fence.join('\n')))
      return blocks
    }

    // Stateless so it can be exercised directly in the client tests; the
    // surrounding <details> and the mode switch stay in SummaryStudio.
    function CatalogPreview({ text, mode }) {
      if (mode === 'markdown') {
        if (!text) return h('p', { style: styles.hint }, '（当前没有可预览的目录文本）')
        return h('div', { className: 'dsh-tg-md', 'data-preview-mode': 'markdown' }, renderMarkdown(text))
      }
      return h('pre', { className: 'dsh-tg-pre' }, text || '（当前没有可预览的目录文本）')
    }

    function signedChars(value) {
      if (!Number.isFinite(value) || value === 0) return ''
      return `${value > 0 ? '+' : ''}${formatChars(value)}`
    }

    function formatRate(rate) {
      if (rate === null || rate === undefined) return '无样本'
      return `${Math.round(rate * 100)}%`
    }

    function btnClass(variant) {
      return variant === 'primary' ? 'dsh-tg-btn dsh-tg-btn-primary' : 'dsh-tg-btn'
    }

    async function request(path, options) {
      const response = await fetch(`${API}${path}`, {
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        ...options,
      })
      const text = await response.text()
      let body
      try {
        body = text.length > 0 ? JSON.parse(text) : undefined
      } catch {
        body = undefined
      }
      if (!response.ok) {
        const message = body?.error ?? body?.reason ?? `HTTP ${response.status}`
        throw new Error(message)
      }
      return body
    }

    function draftFromPreset(preset) {
      return {
        mode: preset.mode,
        // Older hosts omit the field; the default is `fork-only`.
        subagents: SUBAGENT_SCOPES[preset.subagents] !== undefined ? preset.subagents : 'fork-only',
        tools: Object.fromEntries(preset.rows
          .filter(row => row.state !== 'resident')
          // An upstream-managed tool gates itself; a `deferred` record is a
          // no-op the runtime already yields to. Normalise it away so saving
          // another row does not write the meaningless record back.
          .filter(row => !(row.upstream === true && row.state === 'deferred'))
          .map(row => [row.name, row.state])),
        keep: [...preset.keep],
        keepPrefixes: [...preset.keepPrefixes],
      }
    }

    // Key order differs between a server draft and an edited one; compare on a
    // canonical form so a saved edit is recognised as saved.
    function canonical(value) {
      if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
      if (value !== null && typeof value === 'object') {
        return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
      }
      return JSON.stringify(value)
    }

    // One dismissible toast for both the panel and the summary editor. The
    // tone only changes the frame colour; the close affordance is constant.
    function MessageBar({ message, onClose }) {
      const tone = message.tone === 'ok' ? TOKEN.ok : message.tone === 'warn' ? TOKEN.warn : TOKEN.error
      // An error must reach assistive technology when it appears, without the
      // user having to go looking for it.
      const isError = message.tone !== 'ok' && message.tone !== 'warn'
      return h('div', {
        style: { ...styles.alert(tone), display: 'flex', alignItems: 'flex-start', gap: '8px' },
        role: isError ? 'alert' : 'status',
        'aria-live': isError ? 'assertive' : 'polite',
      },
        h('span', { style: { flex: '1 1 auto', minWidth: 0, lineHeight: 1.5 } }, message.text),
        h('button', {
          type: 'button',
          className: 'dsh-tg-alert-close',
          'aria-label': '关闭提示',
          title: '关闭提示',
          onClick: onClose,
        }, '×'),
      )
    }

    function Segmented({ value, onChange, disabled, disabledOptions = {}, optionTitles = {}, title, ariaLabel, options = ['resident', 'deferred', 'disabled'], labels = STATE_LABELS }) {
      // Every group needs an accessible name; a row-level control without an
      // explicit label falls back to the option set it offers.
      const name = ariaLabel ?? title ?? options.map(state => labels[state]).join(' / ')
      return h(
        'div',
        { className: 'dsh-tg-seg', role: 'group', title, 'aria-label': name },
        options.map(state =>
          h(
            'button',
            {
              key: state,
              type: 'button',
              disabled: disabled || disabledOptions[state] === true,
              title: optionTitles[state] ?? undefined,
              'aria-pressed': value === state,
              onClick: () => onChange(state),
              className: 'dsh-tg-seg-btn',
            },
            labels[state],
          ),
        ),
      )
    }

    function hasActiveTextSelection() {
      return typeof window !== 'undefined' && typeof window.getSelection === 'function'
        && String(window.getSelection() ?? '').length > 0
    }

    function renderDraftModelSelect({ plan, routing, disabled, onChange, ariaLabel }) {
      const routeValue = plan?.source === 'saved'
        ? JSON.stringify({ provider: plan.provider, model: plan.model })
        : ''
      const routeGroups = plan?.options?.groups ?? []
      return h('div', { className: 'dsh-tg-field-atom' },
        h('span', null, '起草模型'),
        h('select', {
          className: 'dsh-tg-select',
          style: { flex: '0 1 210px', maxWidth: '210px', padding: '2px 6px', fontSize: '11px' },
          value: routeValue,
          disabled: disabled || routing,
          'aria-label': ariaLabel,
          title: '选择即生效（精简描述与按需目录共用）',
          onChange,
        },
          h('option', { value: '' }, plan?.enabled !== true
            ? '跟随 Profile 默认模型'
            : plan.source === 'config'
              ? `跟随插件配置（${plan.provider} / ${plan.model}）`
              : plan.source === 'profile'
                ? `跟随 Profile 默认（${plan.provider} / ${plan.model}）`
                : '跟随 Profile 默认模型'),
          routeGroups.map(group => h('optgroup', { key: group.id, label: group.name },
            group.models.map(model => h('option', {
              key: `${group.id}/${model.id}`,
              value: JSON.stringify({ provider: group.id, model: model.id }),
            }, `${model.name}（${group.name}）`)),
          )),
        ),
        routing ? h('span', { role: 'status', style: styles.dim }, '保存中…') : null,
      )
    }

    function renderSearchBox({ value, onChange, placeholder, ariaLabel }) {
      return h('div', { className: 'dsh-tg-search-wrap' },
        h('input', {
          className: 'dsh-tg-input dsh-tg-search-input',
          placeholder,
          'aria-label': ariaLabel,
          value,
          onChange: event => onChange(event.target.value),
        }),
        value.length > 0
          ? h('button', {
              type: 'button',
              className: 'dsh-tg-search-clear',
              'aria-label': '清除搜索',
              title: '清除搜索',
              onClick: () => onChange(''),
            }, '×')
          : null,
      )
    }

    function Chips({ items, onRemove }) {
      if (items.length === 0) return h('span', { style: styles.dim }, '暂无')
      const removable = typeof onRemove === 'function'
      return h(
        'div',
        { className: 'dsh-tg-chips' },
        items.map(item =>
          h(
            'span',
            { key: item, className: 'dsh-tg-chip' },
            item,
            removable
              ? h('button', {
                  type: 'button',
                  onClick: () => onRemove(item),
                  'aria-label': `移除 ${item}`,
                  className: 'dsh-tg-chip-rm',
                }, '×')
              : null,
          ),
        ),
      )
    }

    function Panel(props) {
      const close = typeof props?.close === 'function' ? props.close : undefined
      const [state, setState] = useState({ status: 'loading' })
      const [activeId, setActiveId] = useState(undefined)
      const [drafts, setDrafts] = useState({})
      const [query, setQuery] = useState('')
      const [filter, setFilter] = useState('all')
      const [message, setMessage] = useState(undefined)
      const [busy, setBusy] = useState(false)
      const [subTab, setSubTab] = useState('policy')
      // v3 information architecture: policy editing and analytics are two
      // mutually exclusive top-level views; the analytics scope is independent
      // of the preset being edited (it can compare every active preset).
      const [topTab, setTopTab] = useState('config')
      const [statsScope, setStatsScope] = useState('all')
      const [collapsed, setCollapsed] = useState({})
      // Collapse overrides written while a search is active. A search starts by
      // showing every match (auto-expanded); a click during the search writes
      // the same intent into both maps so the toggle has a visible effect and
      // clearing the search cannot undo what the user just did.
      const [collapsedInSearch, setCollapsedInSearch] = useState({})
      const [summaryDirtyByPreset, setSummaryDirtyByPreset] = useState({})
      const [summaryDraftsByPreset, setSummaryDraftsByPreset] = useState({})
      const [summaryResetsByPreset, setSummaryResetsByPreset] = useState({})
      const [clusterHintDraftsByPreset, setClusterHintDraftsByPreset] = useState({})
      const [clusterHintResetsByPreset, setClusterHintResetsByPreset] = useState({})
      const [summaryBusy, setSummaryBusy] = useState(false)
      // The approved prototype opens every view on the full list; a narrower
      // default made the tab count and the list disagree on first open.
      const [slimFilter, setSlimFilter] = useState('all')
      const [slimQuery, setSlimQuery] = useState('')
      const [slimCollapsed, setSlimCollapsed] = useState({})
      const [slimCollapsedInSearch, setSlimCollapsedInSearch] = useState({})
      const [slimExpanded, setSlimExpanded] = useState({})
      // Slim description drafts live per preset: the same tool name can carry
      // different wording under different presets, and an unsaved draft must
      // never resurface after switching away and back.
      const [slimDraftsByPreset, setSlimDraftsByPreset] = useState({})
      const [slimLimitInput, setSlimLimitInput] = useState('')
      const [slimBusy, setSlimBusy] = useState(false)
      const [slimProgress, setSlimProgress] = useState('')
      const [draftPlan, setDraftPlan] = useState({ enabled: false, reason: '' })
      const [draftRouting, setDraftRouting] = useState(false)
      const [focusedSlimTool, setFocusedSlimTool] = useState(undefined)
      const [keepInput, setKeepInput] = useState('')
      const [prefixInput, setPrefixInput] = useState('')
      // Last governance strategy per preset. Toggling 治理 → 直通 → 治理 must
      // return to the same strategy without clearing the tri-state / keep draft.
      const [lastGovStrategy, setLastGovStrategy] = useState({})
      // `undefined` follows the server: a profile without a policy file opens
      // straight into the wizard, and saving or skipping settles it to false.
      const [wizardOpen, setWizardOpen] = useState(undefined)
      const [wizardStep, setWizardStep] = useState(1)
      const [initDrafts, setInitDrafts] = useState({})
      const [initLastGov, setInitLastGov] = useState({})
      const [initBusy, setInitBusy] = useState(false)
      const [jumpSummary, setJumpSummary] = useState(false)
      const [moreOpen, setMoreOpen] = useState(false)
      const moreRef = useRef(null)
      const summaryActions = useRef(null)
      const alive = useRef(true)
      const dataRef = useRef(undefined)
      const loadSeq = useRef(0)

      useEffect(() => () => { alive.current = false }, [])
      useEffect(() => {
        if (!moreOpen || typeof document === 'undefined') return undefined
        // Opening the menu moves focus into it, and Up/Down walk the items so a
        // keyboard user never has to Tab through the panel to reach them.
        const menu = document.getElementById('dsh-tg-more-menu')
        const items = () => {
          const all = menu === null ? [] : [...menu.querySelectorAll('[role="menuitem"]:not([disabled])')]
          return all
        }
        const onMouseDown = event => {
          if (moreRef.current && typeof moreRef.current.contains === 'function' && moreRef.current.contains(event.target)) return
          setMoreOpen(false)
        }
        items()[0]?.focus?.()
        const onKeyDown = event => {
          if (event.key === 'Escape') {
            setMoreOpen(false)
            // Focus must land back on the control that opened the menu, or the
            // next Tab continues from a detached node.
            document.getElementById('dsh-tg-more-btn')?.focus?.()
            return
          }
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
          const list = items()
          if (list.length === 0) return
          event.preventDefault()
          const at = list.indexOf(document.activeElement)
          const next = event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? list.length - 1
              : event.key === 'ArrowDown'
                ? (at + 1) % list.length
                : (at - 1 + list.length) % list.length
          list[next]?.focus?.()
        }
        document.addEventListener('mousedown', onMouseDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('mousedown', onMouseDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [moreOpen])

      const load = useCallback(async resetPreset => {
        const seq = ++loadSeq.current
        setState(previous => ({ ...previous, status: previous.data ? 'refreshing' : 'loading' }))
        try {
          const data = await request('/state')
          if (!alive.current || seq !== loadSeq.current) return false
          const previousData = dataRef.current
          dataRef.current = data
          setState({ status: 'ready', data })
          setDrafts(previous => {
            const next = {}
            for (const preset of data.presets ?? []) {
              const fresh = draftFromPreset(preset)
              const current = previous[preset.id]
              const before = (previousData?.presets ?? []).find(item => item.id === preset.id)
              if (current === undefined || resetPreset === '*' || resetPreset === preset.id || before === undefined) {
                next[preset.id] = fresh
              } else if (canonical(current) === canonical(draftFromPreset(before))) {
                // An untouched draft follows the server, so a change made in
                // another session cannot be overwritten by a stale form. A
                // dirty draft is preserved; saving it is an explicit action.
                next[preset.id] = fresh
              } else {
                next[preset.id] = current
              }
            }
            return next
          })
          setActiveId(current => current ?? data.presets?.[0]?.id)
          setMessage(undefined)
          return true
        } catch (error) {
          if (!alive.current || seq !== loadSeq.current) return false
          const text = String(error?.message ?? error)
          if (dataRef.current !== undefined) {
            setState({ status: 'ready', data: dataRef.current })
            setMessage({ tone: 'error', text: `刷新状态失败：${text}` })
          } else {
            setState({ status: 'error', error: text })
          }
          return false
        }
      }, [])

      useEffect(() => { void load() }, [load])

      const data = state.data
      const presets = data?.presets ?? []
      // `/state` also lists presets the registry no longer knows (stale) or
      // ones that failed to load; the host rejects a batch containing them, so
      // the wizard only offers the presets it can actually write.
      const initTargets = presets.filter(item => item.stalePreset !== true && item.broken !== true)
      const preset = presets.find(item => item.id === activeId) ?? presets[0]
      const draft = preset === undefined ? undefined : drafts[preset.id] ?? draftFromPreset(preset)
      // Slim drafts of the preset being edited; every writer targets that
      // preset's bucket so a switch never mixes two presets' wording.
      const slimDrafts = preset === undefined ? {} : (slimDraftsByPreset[preset.id] ?? {})
      const setSlimDrafts = useCallback(updater => {
        const id = preset?.id
        if (id === undefined) return
        setSlimDraftsByPreset(previous => {
          const bucket = previous[id] ?? {}
          const next = typeof updater === 'function' ? updater(bucket) : { ...bucket, ...updater }
          return { ...previous, [id]: next ?? {} }
        })
      }, [preset])

      // A profile with no policy file is uninitialized: the wizard is the
      // default view, not an option buried behind the regular panel.
      const configExists = data?.config?.exists !== false
      const scanned = data?.scan?.scanned === true
      const showWizard = wizardOpen === true || (wizardOpen === undefined && !configExists)
      /** Wizard draft of one preset: manual edits, else saved policy, else the recommendation. */
      const initDraftOf = item => {
        if (item === undefined) return { mode: 'passthrough', tools: {} }
        const current = initDrafts[item.id] ?? (configExists ? draftFromPreset(item) : recommendedPolicy(item))
        // A legacy `preset-only` on a PTC root cannot isolate anything; the
        // wizard converges it to on-demand disclosure instead of re-saving a
        // record the host would silently degrade.
        if (current.mode === 'preset-only' && !presetCanIsolate(item)) {
          return { ...current, mode: 'governance', tools: { ...(current.tools ?? {}) } }
        }
        return current
      }
      /** Strategy the wizard restores when a preset card leaves passthrough. */
      const initGovStrategyOf = item => {
        if (item === undefined) return 'governance'
        const remembered = initLastGov[item.id]
        if (remembered === 'governance' || remembered === 'preset-only') return remembered
        const current = initDraftOf(item)
        if (current.mode === 'governance' || current.mode === 'preset-only') return current.mode
        return defaultGovStrategy(item)
      }

      const dirty = useMemo(() => {
        if (preset === undefined || draft === undefined) return false
        const base = draftFromPreset(preset)
        return canonical(base) !== canonical(draft)
      }, [preset, draft])

      /** Saved slim descriptions of the active preset's tool set. */
      const slimSavedTextOf = useCallback(name => {
        const entry = data?.slim?.entries?.[name]
        return typeof entry?.description === 'string' ? entry.description : ''
      }, [data])

      // A slim draft is a real unsaved change: it must light the same tab dot
      // and floating bar as a policy edit, and "撤销" must clear it.
      const slimDraftDirty = useMemo(
        () => slimDirtyNames(slimDrafts, slimSavedTextOf).length > 0,
        [slimDrafts, slimSavedTextOf],
      )
      const slimDirtyOf = useCallback(item => {
        const bucket = slimDraftsByPreset[item?.id] ?? {}
        return slimDirtyNames(bucket, name => {
          const entry = data?.slim?.entries?.[name]
          return typeof entry?.description === 'string' ? entry.description : ''
        }).length > 0
      }, [data, slimDraftsByPreset])

      // Tab dots must survive a preset switch: every preset's policy draft
      // lives in one map, so compare each against its server snapshot.
      const policyDirtyOf = useCallback(item => {
        const candidate = drafts[item.id]
        return candidate !== undefined && canonical(candidate) !== canonical(draftFromPreset(item))
      }, [drafts])

      const updateDraft = useCallback(patch => {
        if (preset === undefined) return
        setDrafts(previous => ({
          ...previous,
          [preset.id]: { ...(previous[preset.id] ?? draftFromPreset(preset)), ...patch },
        }))
      }, [preset])

      /** Remembered governance mode for a preset, else its saved / recommended one. */
      const govStrategyOf = useCallback(item => {
        if (item === undefined) return 'governance'
        const remembered = lastGovStrategy[item.id]
        if (remembered === 'governance' || remembered === 'preset-only') return remembered
        return defaultGovStrategy(item)
      }, [lastGovStrategy])

      // Top level is two-state: passthrough or governance. Switching back to
      // governance restores the remembered strategy and leaves the tri-state /
      // keep draft untouched, so a round trip changes nothing by itself.
      const setTopMode = useCallback(enabled => {
        if (preset === undefined || draft === undefined) return
        if (!enabled) {
          if (draft.mode !== 'passthrough') {
            setLastGovStrategy(previous => ({ ...previous, [preset.id]: draft.mode }))
          }
          updateDraft({ mode: 'passthrough' })
          return
        }
        const remembered = govStrategyOf(preset)
        const next = remembered === 'preset-only' && !presetCanIsolate(preset)
          ? 'governance'
          : remembered
        updateDraft({ mode: next })
      }, [draft, govStrategyOf, preset, updateDraft])

      const setGovStrategy = useCallback(strategy => {
        if (preset === undefined || draft === undefined) return
        if (strategy === 'preset-only' && !presetCanIsolate(preset)) return
        setLastGovStrategy(previous => ({ ...previous, [preset.id]: strategy }))
        updateDraft({ mode: strategy })
      }, [draft, preset, updateDraft])

      const setToolState = useCallback((name, next) => {
        if (preset === undefined || draft === undefined) return
        const tools = { ...draft.tools }
        if (next === 'resident') delete tools[name]
        else tools[name] = next
        updateDraft({ tools })
      }, [draft, preset, updateDraft])

      const setClusterState = useCallback((cluster, next) => {
        if (draft === undefined) return
        const tools = { ...draft.tools }
        const presetRows = preset?.rows ?? []
        for (const item of cluster.tools) {
          // Upstream-managed tools gate themselves; deferring them would be a
          // no-op that the runtime immediately yields to.
          if (item.reserved || item.exempt || item.upstream) continue
          // Same-class loader protection pins the tool resident at runtime:
          // writing a deferral here would be silently overridden and would
          // inflate the reported saving. "套用推荐" skips these too.
          if (item.conflictLoader) continue
          if (next === 'slim') {
            const fullRow = presetRows.find(entry => entry.name === item.name) ?? item
            if (fullRow.stale === true || fullRow.slimEligible !== true) continue
          }
          if (next === 'resident') delete tools[item.name]
          else tools[item.name] = next
        }
        updateDraft({ tools })
      }, [draft, preset, updateDraft])

      const save = useCallback(async () => {
        if (preset === undefined || draft === undefined) return
        setBusy(true)
        setMessage(undefined)
        try {
          await request(`/presets/${encodeURIComponent(preset.id)}`, {
            method: 'PUT',
            body: JSON.stringify(draft),
          })
          if (!alive.current) return
          const ok = await load(preset.id)
          if (ok) setMessage({ tone: 'ok', text: '已保存，活动会话将在下一步生效。' })
        } catch (error) {
          if (!alive.current) return
          setMessage({ tone: 'error', text: `保存失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [draft, load, preset])

      const discardPolicy = useCallback(() => {
        if (preset === undefined) return
        setDrafts(previous => ({ ...previous, [preset.id]: draftFromPreset(preset) }))
        if (preset.id !== undefined) {
          setSlimDraftsByPreset(previous => {
            if (!Object.hasOwn(previous, preset.id)) return previous
            const next = { ...previous }
            delete next[preset.id]
            return next
          })
        }
        setMessage({ tone: 'warn', text: '已放弃当前预设的未保存策略改动与精简草稿。' })
      }, [preset])

      const rescan = useCallback(async () => {
        setBusy(true)
        setMessage(undefined)
        try {
          await request('/rescan', { method: 'POST' })
          if (!alive.current) return
          const ok = await load()
          if (ok) setMessage({ tone: 'ok', text: '环境已重新扫描。' })
        } catch (error) {
          if (!alive.current) return
          setMessage({ tone: 'error', text: `重扫失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [load])

      const cleanStale = useCallback(async () => {
        if (preset === undefined) return
        setBusy(true)
        try {
          const result = await request(`/presets/${encodeURIComponent(preset.id)}/clean-stale`, { method: 'POST' })
          if (!alive.current) return
          const ok = await load(preset.id)
          if (ok) {
            setMessage({
              tone: 'ok',
              text: result.skipped === 'no-authoritative-view'
                ? '当前没有可用的预设视图，未删除任何配置。'
                : `已清理 ${result.removed ?? 0} 条失效配置。`,
            })
          }
        } catch (error) {
          if (!alive.current) return
          setMessage({ tone: 'error', text: `清理失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [load, preset])

      const reportSummaryDirty = useCallback(value => {
        if (preset === undefined) return
        setSummaryDirtyByPreset(previous => previous[preset.id] === value ? previous : { ...previous, [preset.id]: value })
      }, [preset?.id])

      const addKeep = useCallback(value => {
        const text = String(value ?? '').trim()
        if (draft === undefined || text.length === 0) return
        if (draft.keep.includes(text)) {
          setMessage({ tone: 'warn', text: `工具「${text}」已在 keep 白名单中。` })
          return
        }
        updateDraft({ keep: [...draft.keep, text] })
        setKeepInput('')
        setMessage(undefined)
      }, [draft, updateDraft])

      const addPrefix = useCallback(value => {
        const text = String(value ?? '').trim()
        if (draft === undefined || text.length === 0) return
        if (draft.keepPrefixes.includes(text)) {
          setMessage({ tone: 'warn', text: `前缀「${text}」已在保留列表中。` })
          return
        }
        updateDraft({ keepPrefixes: [...draft.keepPrefixes, text] })
        setPrefixInput('')
        setMessage(undefined)
      }, [draft, updateDraft])

      // ── initialization wizard ────────────────────────────────────────────
      // The wizard never edits the policy drafts above: it writes the whole
      // document once through `POST /initialize`, so a half-finished wizard
      // can never leave a half-written policy behind.
      const initScan = async nextStep => {
        setInitBusy(true)
        setMessage(undefined)
        try {
          await request('/rescan', { method: 'POST' })
          if (!alive.current) return false
          const ok = await load()
          if (!ok) return false
          if (!alive.current) return false
          if (nextStep !== undefined) setWizardStep(nextStep)
          return true
        } catch (error) {
          if (!alive.current) return false
          setMessage({ tone: 'error', text: `环境扫描失败：${String(error?.message ?? error)}` })
          return false
        } finally {
          if (alive.current) setInitBusy(false)
        }
      }

      const skipWizard = async () => {
        // Skipping writes nothing; the panel needs one scan to draw the
        // regular view, and the next open lands back in the wizard.
        if (!scanned) {
          const ok = await initScan()
          if (!ok || !alive.current) return
        }
        setWizardOpen(false)
        setMessage({ tone: 'warn', text: '已跳过初始化：未写入配置，所有预设保持直通零干预。' })
      }

      // Wizard cards use the same two-state top level as the regular panel:
      // 直通 / 治理, with the strategy (按需披露 / 仅保留预设自带) nested.
      const setWizardTop = (item, enabled) => {
        const current = initDraftOf(item)
        if (!enabled) {
          if (current.mode !== 'passthrough') {
            setInitLastGov(previous => ({ ...previous, [item.id]: current.mode }))
          }
          setInitDrafts(previous => ({
            ...previous,
            [item.id]: { ...current, mode: 'passthrough' },
          }))
          return
        }
        const remembered = initGovStrategyOf(item)
        const next = remembered === 'preset-only' && !presetCanIsolate(item)
          ? 'governance'
          : remembered
        const tools = next === 'governance' && current.mode !== 'governance'
          && Object.keys(current.tools ?? {}).length === 0
          ? recommendedPolicy(item).tools
          : { ...(current.tools ?? {}) }
        setInitDrafts(previous => ({
          ...previous,
          [item.id]: { ...current, mode: next, tools },
        }))
      }

      const setWizardStrategy = (item, strategy) => {
        if (strategy === 'preset-only' && !presetCanIsolate(item)) return
        const current = initDraftOf(item)
        setInitLastGov(previous => ({ ...previous, [item.id]: strategy }))
        const tools = strategy === 'governance' && current.mode !== 'governance'
          && Object.keys(current.tools ?? {}).length === 0
          ? recommendedPolicy(item).tools
          : { ...(current.tools ?? {}) }
        setInitDrafts(previous => ({
          ...previous,
          [item.id]: { ...current, mode: strategy, tools },
        }))
      }

      const applyRecommendations = () => {
        // Recommending a strategy resets the mode and the tri-state, but the
        // subagent scope and preset-only keep lists are orthogonal saved
        // choices: keep them so 「套用保守推荐」 does not silently drop them.
        setInitDrafts(previous => Object.fromEntries(presets.map(item => {
          const next = recommendedPolicy(item)
          const prior = previous[item.id] ?? (configExists ? draftFromPreset(item) : undefined)
          if (SUBAGENT_SCOPES[prior?.subagents] !== undefined) next.subagents = prior.subagents
          if (Array.isArray(prior?.keep) && prior.keep.length > 0) next.keep = [...prior.keep]
          if (Array.isArray(prior?.keepPrefixes) && prior.keepPrefixes.length > 0) next.keepPrefixes = [...prior.keepPrefixes]
          return [item.id, next]
        })))
        // Reset the remembered strategies together with the drafts, so a later
        // passthrough round trip returns to the recommendation rather than a
        // strategy the user had picked before clicking 「套用保守推荐」.
        setInitLastGov(Object.fromEntries(initTargets
          .map(item => [item.id, recommendedPolicy(item).mode])
          .filter(([, mode]) => mode !== 'passthrough')))
      }

      const allPassthrough = () => {
        setInitLastGov(previous => {
          const next = { ...previous }
          for (const item of initTargets) {
            const current = initDraftOf(item)
            if (current.mode !== 'passthrough') next[item.id] = current.mode
          }
          return next
        })
        setInitDrafts(previous => Object.fromEntries(presets.map(item => {
          const prior = previous[item.id] ?? (configExists ? draftFromPreset(item) : undefined)
          const entry = { mode: 'passthrough', tools: {} }
          if (SUBAGENT_SCOPES[prior?.subagents] !== undefined) entry.subagents = prior.subagents
          if (Array.isArray(prior?.keep) && prior.keep.length > 0) entry.keep = [...prior.keep]
          if (Array.isArray(prior?.keepPrefixes) && prior.keepPrefixes.length > 0) entry.keepPrefixes = [...prior.keepPrefixes]
          return [item.id, entry]
        })))
      }

      const commitInit = async () => {
        setInitBusy(true)
        setMessage(undefined)
        try {
          const payload = initializePayload(initTargets, initDraftOf)
          const result = await request('/initialize', { method: 'POST', body: JSON.stringify(payload) })
          if (!alive.current) return
          const firstGoverned = initTargets.find(item => initDraftOf(item).mode === 'governance')
          const suffix = result?.backup ? '（原配置已备份为 tool-governance.json.bak）' : ''
          // The write succeeded: leaving the wizard is not conditional on the
          // follow-up read, or a transient `/state` failure would leave the
          // wizard on step 3 able to submit the same payload again. The
          // refresh error is shown by `load` itself.
          const ok = await load('*')
          setWizardOpen(false)
          setInitDrafts({})
          setInitLastGov({})
          setWizardStep(1)
          setTopTab('config')
          setActiveId(firstGoverned?.id ?? initTargets[0]?.id)
          setSubTab(jumpSummary && firstGoverned !== undefined ? 'summaries' : 'policy')
          setMessage(ok
            ? {
              tone: 'ok',
              text: jumpSummary && firstGoverned !== undefined
                ? `初始化已生效${suffix}，已跳转至「目录摘要」；摘要保存对新会话生效。`
                : `初始化已生效${suffix}，活动会话将于下一步应用新策略。`,
            }
            // `load` already reported the refresh error; add that the write itself landed.
            : { tone: 'warn', text: `初始化已写入${suffix}，但状态刷新失败；请点击「重试」读取最新状态。` })
          setJumpSummary(false)
        } catch (error) {
          if (!alive.current) return
          setMessage({ tone: 'error', text: `初始化失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) setInitBusy(false)
        }
      }

      if (state.status === 'loading' && data === undefined) {
        return h('div', { style: styles.root, 'data-tg-scope': '' },
          h('style', null, PANEL_CSS),
          h('p', { style: styles.hint }, '正在读取工具治理状态…'))
      }
      if (state.status === 'error' && data === undefined) {
        return h('div', { style: styles.root, 'data-tg-scope': '' },
          h('style', null, PANEL_CSS),
          h('p', { style: styles.title }, '工具治理'),
          h('div', { style: styles.alert(TOKEN.error), role: 'alert' }, `无法读取状态：${state.error}`),
          h('div', { style: styles.row },
            h('button', { type: 'button', className: btnClass(), onClick: () => void load() }, '重试'),
            close ? h('button', { type: 'button', className: btnClass(), onClick: close }, '关闭') : null,
          ),
        )
      }

      const rows = preset?.rows ?? []
      const savedMetrics = draftMetrics(rows)
      const liveMetrics = draftMetrics(rows, draft?.tools)
      const deferredSaved = deferredRowsOf(rows)
      const staleCount = rows.filter(row => row.stale).length
      const activeSummaryDirty = preset !== undefined && summaryDirtyByPreset[preset.id] === true
      const inSummaryView = draft?.mode === 'governance' && subTab === 'summaries'
      const residue = preset !== undefined && draft !== undefined
        ? presetOnlyBlocked(rows, preset.presetOwn, draft)
        : { total: 0, keptCount: 0, blocked: [] }
      // Budget of the currently selected mode, used by the compact strips for
      // `preset-only` / `passthrough` before the user opens the analytics tab.
      const modeStats = preset !== undefined && draft !== undefined ? presetStats(preset, draft) : undefined

      const draftStateOf = row => effectiveState(row, draft?.tools)
      const policyQueryTerm = query.trim().toLowerCase()
      const policyClusterNameByTool = new Map()
      for (const cluster of preset?.tools ?? []) {
        for (const item of cluster.tools ?? []) {
          policyClusterNameByTool.set(item.name, `${cluster.name ?? ''} ${cluster.id ?? ''}`.toLowerCase())
        }
      }
      const visibleRows = rows.filter(row => {
        if (row.reserved) return false
        if (filter === 'configured') {
          if (!row.configured && !(row.name in (draft?.tools ?? {}))) return false
        } else if (filter !== 'all' && draftStateOf(row) !== filter) return false
        if (policyQueryTerm.length > 0) {
          const clusterLabel = policyClusterNameByTool.get(row.name) ?? ''
          const summaryText = typeof row.summary === 'string' ? row.summary.toLowerCase() : ''
          const slimText = typeof data?.slim?.entries?.[row.name]?.description === 'string'
            ? data.slim.entries[row.name].description.toLowerCase()
            : ''
          if (!row.name.toLowerCase().includes(policyQueryTerm)
            && !clusterLabel.includes(policyQueryTerm)
            && !summaryText.includes(policyQueryTerm)
            && !slimText.includes(policyQueryTerm)) {
            return false
          }
        }
        return true
      })
      const visibleNames = new Set(visibleRows.map(row => row.name))
      const clusters = (preset?.tools ?? []).map(cluster => ({
        ...cluster,
        tools: cluster.tools.filter(item => visibleNames.has(item.name)),
      })).filter(cluster => cluster.tools.length > 0)

      const warnings = [...(data?.warnings ?? []), ...(preset?.warnings ?? [])]
      // A slim draft is an unsaved change of a different layer (the description
      // store, not the policy record), so it stays visible on every sub-view
      // instead of disappearing with the policy editor.
      // The floating bar follows the *preset*, not the sub-view: a policy edit
      // made on 工具列表 must stay reachable from 按需目录 and 精简描述 where
      // the user may realise a description is missing. Only the summary view's
      // own dirty state is added on top of it.
      const activeDirty = inSummaryView
        ? (activeSummaryDirty || slimDraftDirty || dirty)
        : (dirty || slimDraftDirty)
      const policyPath = data?.profile?.policyPath ?? '未知'

      const deltaResident = liveMetrics.residentChars - savedMetrics.residentChars
      const deltaSaving = Math.round(liveMetrics.netSaving * 100) - Math.round(savedMetrics.netSaving * 100)

      // Cross-preset dirty state drives the 策略配置 tab dot and the scope-bar
      // pill, so a draft left on another preset is never silently forgotten.
      const anyDirty = presets.some(item => policyDirtyOf(item)
        || summaryDirtyByPreset[item.id] === true
        || slimDirtyOf(item))
      const otherDirty = presets.filter(item => item.id !== preset?.id
        && (policyDirtyOf(item) || summaryDirtyByPreset[item.id] === true || slimDirtyOf(item))).length
      // A draft left on another preset needs a one-click way back to it: the
      // scope-bar pill and the save bar both jump to that preset instead of
      // only counting it.
      const firstOtherDirty = presets.find(item => item.id !== preset?.id
        && (policyDirtyOf(item) || summaryDirtyByPreset[item.id] === true || slimDirtyOf(item)))

      /** Switch the editor to another preset without carrying view filters over. */
      const switchPreset = useCallback(presetId => {
        setActiveId(presetId)
        setQuery('')
        setSlimQuery('')
        setSlimExpanded({})
        setFocusedSlimTool(undefined)
        setFilter('all')
        setMessage(undefined)
      }, [])

      const patchDraft = (presetId, patch) => {
        const target = presets.find(item => item.id === presetId)
        if (target === undefined) return
        setDrafts(previous => ({
          ...previous,
          [presetId]: { ...(previous[presetId] ?? draftFromPreset(target)), ...patch },
        }))
      }

      const patchDraftTool = (presetId, name, next) => {
        const target = presets.find(item => item.id === presetId)
        if (target === undefined) return
        setDrafts(previous => {
          const base = previous[presetId] ?? draftFromPreset(target)
          const tools = { ...base.tools }
          if (next === 'resident') delete tools[name]
          else tools[name] = next
          return { ...previous, [presetId]: { ...base, tools } }
        })
        setMessage({ tone: 'warn', text: `已将「${name}」的草稿改为「${STATE_LABELS[next] ?? next}」；返回「策略」保存后生效。` })
      }

      const jumpToStats = presetId => {
        setStatsScope(presetId)
        setTopTab('stats')
        setMessage(undefined)
      }

      const deltaLabel = deltaResident !== 0 || deltaSaving !== 0
        ? `（预计 ${deltaSaving > 0 ? '+' : ''}${deltaSaving}% / ${signedChars(deltaResident) || '0'}）`
        : ''
      // Plan 2: full-width dedicated metric strip below the sub-tabs row so
      // long breakdown counters never wrap into a floating right-aligned stair.
      const compactSummary = h('div', {
        className: 'dsh-tg-subnav-metrics',
        role: 'status',
        'aria-label': '当前草稿指标',
      },
        h('span', { className: 'dsh-tg-subnav-metrics-line' },
          '常驻 ', h('strong', null, `${formatChars(liveMetrics.residentChars)}字`),
          deltaLabel !== '' ? h('span', { className: 'dsh-tg-kpi-delta' }, deltaLabel) : null,
          ' · 节省 ', h('strong', null, `${Math.round(liveMetrics.netSaving * 100)}%`),
        ),
        h('span', { className: 'dsh-tg-subnav-metrics-sub' },
          '常驻 ', h('strong', null, `${liveMetrics.residentCount} / ${liveMetrics.activeTotalCount} 项`),
          liveMetrics.slimCount > 0 ? `（含精简 ${liveMetrics.slimCount}）` : null,
          liveMetrics.slimSavedChars > 0 ? ` · 精简省 ${formatChars(liveMetrics.slimSavedChars)}字` : null,
          ' · 按需 ', h('strong', null, String(liveMetrics.deferredCount)),
          ' · 禁用 ', h('strong', null, String(liveMetrics.disabledCount)),
          ' · 内置 ', h('strong', null, String(liveMetrics.upstreamCount)),
        ),
      )

      // Compact B inline strategy control inside the borderless scope bar.
      // PTC roots cannot enumerate preset-owned tools, so they show a quiet
      // read-only label; legacy `preset-only` records keep a one-click fix.
      const strategyField = preset === undefined || preset.stalePreset || draft === undefined || draft.mode === 'passthrough'
        ? null
        : presetCanIsolate(preset)
          ? h('select', {
              className: 'dsh-tg-ghost-select',
              'aria-label': '治理方式',
              'data-gov-strategy': draft.mode,
              value: draft.mode,
              disabled: busy,
              onChange: event => setGovStrategy(event.target.value),
            },
              h('option', { value: 'governance' }, '按需加载'),
              h('option', { value: 'preset-only' }, '仅自带工具'),
            )
          : draft.mode === 'preset-only'
            ? h('div', { className: 'dsh-tg-scope-value' },
                h('span', {
                  className: 'dsh-tg-scope-static',
                  'data-gov-strategy': 'preset-only',
                  title: '该预设无法枚举预设自带工具，此选择会降级为不裁剪',
                }, '仅自带工具'),
                h('button', {
                  type: 'button',
                  className: 'dsh-tg-linkbtn',
                  'data-gov-strategy': 'governance',
                  onClick: () => setGovStrategy('governance'),
                }, '改为按需加载'))
            : h('span', {
                className: 'dsh-tg-scope-static',
                'data-gov-strategy': 'governance',
                title: 'PTC 预设不支持仅自带工具隔离',
              }, '按需加载')

      // Subagent scope only exists inside on-demand governance.
      const subagentField = preset === undefined || preset.stalePreset || draft === undefined
        || draft.mode !== 'governance'
        ? null
        : h(React.Fragment, null,
            h('span', { style: styles.dim, 'aria-hidden': true }, '·'),
            h('select', {
              className: 'dsh-tg-ghost-select',
              'aria-label': '子代理范围',
              'data-subagent-scope': draft.subagents ?? 'fork-only',
              value: draft.subagents ?? 'fork-only',
              disabled: busy,
              onChange: event => updateDraft({ subagents: event.target.value }),
            },
              Object.entries(SUBAGENT_SCOPES).map(([value, label]) => h('option', { key: value, value }, label)),
            ),
          )

      const pendingSlimRows = draft?.mode === 'governance'
        ? rows.filter(row => !row.stale && row.slimEligible === true && draftStateOf(row) === 'slim' && row.slimStatus !== 'ready')
        : []
      const pendingSlimSet = new Set(pendingSlimRows.map(row => row.name))
      const openPendingSlim = toolName => {
        setSubTab('slim')
        setSlimFilter('pending')
        setSlimQuery('')
        setFocusedSlimTool(toolName)
        if (toolName) {
          setSlimExpanded(previous => ({ ...previous, [toolName]: true }))
        }
      }

      const policyView = draft?.mode === 'governance'
        ? h('div', {
            className: 'dsh-tg-pane',
            'data-pane': 'policy',
            id: 'dsh-tg-panel-policy',
            role: 'tabpanel',
            'aria-labelledby': 'dsh-tg-tab-policy',
            style: paneStyle('policy', subTab),
          },
            h('div', { className: 'dsh-tg-toolbar' },
              renderSearchBox({
                value: query,
                onChange: setQuery,
                placeholder: '搜索工具、簇名或文案…',
                ariaLabel: '搜索工具',
              }),
              h('select', {
                className: 'dsh-tg-select',
                'aria-label': '按状态筛选',
                value: filter,
                onChange: event => setFilter(event.target.value),
              },
                Object.entries(FILTER_LABELS).map(([value, label]) => h('option', { key: value, value }, label)),
              ),
              h('button', {
                type: 'button',
                className: btnClass(),
                onClick: () => {
                  const tools = {}
                  for (const row of rows) {
                    if (row.reserved || row.exempt || row.conflictLoader) continue
                    // Upstream-managed and stale entries are not part of the
                    // recommendation, but an existing choice must not
                    // disappear just because the row is not applicable.
                    const currentState = draftStateOf(row)
                    if (row.upstream) {
                      if (currentState === 'disabled') tools[row.name] = 'disabled'
                      continue
                    }
                    if (row.stale) {
                      if (currentState !== 'resident') tools[row.name] = currentState
                      continue
                    }
                    if (shouldRecommendDefer(row)) tools[row.name] = 'deferred'
                  }
                  updateDraft({ mode: 'governance', tools })
                },
              }, '套用推荐'),
              h('button', {
                type: 'button',
                className: btnClass(),
                // Q6: mirror 套用推荐's preservation rule. Clearing the table
                // would silently drop a saved upstream 禁用 and every stale
                // entry, so those rows keep their stored state here too.
                title: '把普通工具全部设为常驻；上游自管的屏蔽与失效配置保持原样',
                onClick: () => {
                  const tools = {}
                  for (const row of rows) {
                    // Only the rows that carry a stored choice outside the
                    // four-state draft need preserving.
                    if (!row.upstream && !row.stale) continue
                    const currentState = draftStateOf(row)
                    if (currentState !== 'resident') tools[row.name] = currentState
                  }
                  updateDraft({ mode: 'governance', tools })
                },
              }, '全设为常驻'),
              staleCount > 0
                ? h('button', { type: 'button', className: btnClass(), disabled: busy, onClick: () => void cleanStale() }, `清理失效（${staleCount}）`)
                : null,
            ),
            h('div', { className: 'dsh-tg-tool dsh-tg-tool-head' },
              h('span', { className: 'dsh-tg-col-head', title: '工具名；右侧标签标注豁免 / 自管' }, '工具'),
              h('span', { className: 'dsh-tg-num dsh-tg-col-head', title: '工具定义字符数：常驻时计入首轮上下文，数值越大越占预算' }, '字符'),
              h('span', { className: 'dsh-tg-num dsh-tg-col-head', title: '使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见该工具的会话数；悬停行内数字可看具体样本' }, '使用率'),
              h('span', { className: 'dsh-tg-col-head', style: { justifySelf: 'end' }, title: '豁免：agent 自有层，不受本插件治理；自管：上游自管，由宿主按技能/状态放行' }, '状态'),
              h('span', { className: 'dsh-tg-col-head', style: { justifySelf: 'end' }, title: '常驻：首轮即提供；按需：进目录，按需解锁；禁用：不下发且拒绝解锁' }, '加载方式'),
            ),
            h('div', { className: 'dsh-tg-cluster-list' },
              clusters.length === 0
                ? h('div', { style: { ...styles.hint, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                    h('span', null,
                      policyQueryTerm.length > 0
                        ? `没有匹配「${query.trim()}」的工具。`
                        : `当前筛选「${FILTER_LABELS[filter] ?? filter}」下没有工具。`),
                    policyQueryTerm.length > 0 || filter !== 'all'
                      ? h('button', {
                          type: 'button',
                          className: 'dsh-tg-linkbtn',
                          onClick: () => { setFilter('all'); setQuery('') },
                        }, '清除筛选')
                      : null,
                  )
                : clusters.map(cluster => {
                    const key = `${preset.id}:${cluster.id}`
                    // While searching every match starts expanded; a click then
                    // writes the same value into the persistent map, so it has
                    // a visible effect and survives the search ending.
                    const searching = policyQueryTerm.length > 0
                    const isCollapsed = searching
                      ? (collapsedInSearch[key] ?? false)
                      : collapsed[key] === true
                    // Upstream-managed rows are excluded from the bulk control:
                    // they offer no meaningful tri-state.
                    const editable = cluster.tools.filter(item => !item.reserved && !item.exempt && !item.conflictLoader && !item.upstream)
                    const states = new Set(editable.map(item => draftStateOf(item)))
                    const clusterState = states.size === 1 ? [...states][0] : undefined
                    return h('div', { key: cluster.id, className: 'dsh-tg-cluster' },
                      h('div', { className: 'dsh-tg-cluster-head' },
                        h('button', {
                          type: 'button',
                          className: 'dsh-tg-cluster-toggle',
                          'aria-expanded': !isCollapsed,
                          onClick: () => {
                            if (searching) {
                              setCollapsedInSearch(previous => ({ ...previous, [key]: !isCollapsed }))
                              setCollapsed(previous => ({ ...previous, [key]: !isCollapsed }))
                            } else {
                              setCollapsed(previous => ({ ...previous, [key]: !isCollapsed }))
                            }
                          },
                        },
                          h('span', { 'aria-hidden': true }, isCollapsed ? '▸' : '▾'),
                          h('span', null, cluster.name),
                          h('span', { style: styles.dim }, `${cluster.tools.length} 个`),
                        ),
                        editable.length > 0
                          ? h(Segmented, {
                              value: clusterState ?? 'mixed',
                              options: ['resident', 'slim', 'deferred', 'disabled'],
                              disabledOptions: {
                                slim: !editable.some(item => {
                                  const fullRow = rows.find(entry => entry.name === item.name) ?? item
                                  return fullRow.stale !== true && fullRow.slimEligible === true
                                }),
                              },
                              onChange: next => setClusterState(cluster, next),
                              ariaLabel: `${cluster.name} 工具簇策略`,
                            })
                          : h('span', { style: styles.dim },
                              cluster.tools.some(item => item.upstream)
                                ? '内置自管，由宿主按技能/状态放行'
                                : '不可配置'),
                      ),
                      isCollapsed ? null : cluster.tools.map(clusterItem => {
                        const fullRow = rows.find(entry => entry.name === clusterItem.name)
                        const item = fullRow ? { ...clusterItem, ...fullRow } : clusterItem
                        const current = draftStateOf(item)
                        const badges = []
                        // The status column carries configuration facts only.
                        // `loaded` is a cross-session aggregate that the panel
                        // cannot attribute to any one conversation, so it is not
                        // rendered; stale rows are surfaced by the 清理失效（N）
                        // button above instead of a per-row badge.
                        if (item.exempt) {
                          const exemptTitle = item.exemptReason || (item.presetManaged ? '预设自管，实际常驻' : '豁免：注册在 agent 自有层，不受本插件治理')
                          badges.push(h('span', { key: 'exempt', style: styles.badge(TOKEN.ok), title: exemptTitle }, item.presetManaged ? '预设自管' : '豁免'))
                        } else if (item.conflictLoader) {
                          badges.push(h('span', { key: 'conflict-loader', style: styles.badge(TOKEN.warn), title: '同类加载器由插件保护常驻，避免折叠后自锁死' }, '保护'))
                        }
                        if (item.upstream) badges.push(h('span', { key: 'upstream', style: styles.badge(TOKEN.warn), title: '自管：上游自管，由宿主按技能/状态放行，不受本插件按需折叠治理' }, '自管'))
                        const slimEligibleRow = item.stale !== true && item.slimEligible === true
                        const slimReady = slimEligibleRow && item.slimStatus === 'ready'
                        const slimPending = current === 'slim' && slimEligibleRow && item.slimStatus !== 'ready'
                        if (slimPending) {
                          badges.push(h('button', {
                            key: 'slim-pending',
                            type: 'button',
                            style: { ...styles.badge(TOKEN.warn), background: 'transparent', cursor: 'pointer' },
                            title: '点击前往「精简描述」为该工具填写或 AI 起草文案',
                            onClick: () => openPendingSlim(item.name),
                          }, '待补文案 →'))
                        }
                        const slimDisableTitle = item.stale === true
                          ? '失效工具不可精简'
                          : item.slimEligible !== true
                            ? (item.slimIneligibleReason === 'dynamic-description'
                                ? '动态 description getter 工具不支持精简常驻'
                                : '该工具不可精简')
                            : item.slimStatus === 'stale'
                              ? '原文已变更（哈希失配）：可先选中，保存前需在「精简描述」重新保存'
                              : !slimReady
                                ? '暂无精简文案：可先选中，保存前统一在「精简描述」手动输入或 AI 起草'
                                : undefined
                        const recommendMin = data?.slim?.recommendMinDesc ?? 600
                        const showRecommendSlim = current === 'resident'
                          && item.slimEligible === true
                          && item.slimStatus === 'missing'
                          && (item.descriptionChars ?? 0) >= recommendMin
                        const effectiveChars = current === 'slim' && slimReady && typeof item.slimSavedChars === 'number'
                          ? Math.max(0, item.chars - item.slimSavedChars)
                          : item.chars
                        const inlineConfiguredNote = (item.configuredState === 'deferred' || item.configuredState === 'disabled' || item.configuredState === 'slim')
                          ? (item.exempt
                              ? (item.presetManaged ? '预设自管，实际常驻' : '自有层，实际常驻')
                              : (item.conflictLoader ? '防死锁保护，实际常驻' : null))
                          : null
                        return h('div', { key: item.name, className: 'dsh-tg-tool' },
                          h('div', { className: 'dsh-tg-tool-name-cell' },
                            h('span', { className: 'dsh-tg-tool-name', title: item.name }, item.name),
                            inlineConfiguredNote
                              ? h('span', { style: { ...styles.dim, color: TOKEN.warn, marginLeft: '6px' }, title: '已保存配置对该工具不生效，当前会话实际常驻' }, inlineConfiguredNote)
                              : item.slimStatus === 'stale'
                                ? h('span', { style: { ...styles.dim, color: TOKEN.warn, marginLeft: '6px' }, title: '上游原描述已变更，已回退原版' }, '精简已陈旧')
                                : showRecommendSlim
                                  ? h('span', { style: { ...styles.dim, marginLeft: '6px' }, title: `顶层描述 ${item.descriptionChars} 字（≥ ${recommendMin}），可前往「精简描述」优化` }, '可精简')
                                  : null,
                          ),
                          h('span', {
                            className: 'dsh-tg-num',
                            style: { cursor: 'help' },
                            title: current === 'slim' && slimReady && (item.slimSavedChars ?? 0) > 0
                              ? `精简后字符数：${formatChars(effectiveChars)}（原文 ${formatChars(item.chars)}，省 ${formatChars(item.slimSavedChars)}）`
                              : `工具定义字符数：${formatChars(item.chars)}（本工具定义原文的长度，常驻时计入首轮上下文）`,
                            'aria-label': `工具定义字符数 ${formatChars(effectiveChars)}`,
                          }, formatChars(effectiveChars)),
                          h('span', {
                            className: 'dsh-tg-num',
                            style: { cursor: 'help' },
                            title: item.rate === null || item.rate === undefined
                              ? '使用率：采样窗口内该工具未出现过，暂无可比数据'
                              : `使用率：${formatRate(item.rate)}（${item.callSessions ?? '?'}/${item.visibleSessions ?? '?'} 个采样会话调用过该工具）`,
                            'aria-label': `使用率 ${formatRate(item.rate)}`,
                          }, formatRate(item.rate)),
                          h('div', { className: 'dsh-tg-tool-badges' }, badges),
                          item.reserved
                            ? h('span', { style: { ...styles.dim, justifySelf: 'end' } }, '保留项')
                            : (item.exempt || item.conflictLoader)
                              ? h(Segmented, {
                                  value: 'resident',
                                  onChange: () => {},
                                  disabled: true,
                                  title: item.conflictLoader
                                    ? '同类加载器由插件保护常驻，避免折叠后自锁死'
                                    : (item.exemptReason || (item.presetManaged ? '预设自管，实际常驻' : '豁免：注册在 agent 自有层，不受本插件治理')),
                                  ariaLabel: `${item.name} 策略（${item.conflictLoader ? '保护常驻' : (item.presetManaged ? '预设自管' : '豁免')}，不可修改）`,
                                })
                              : item.upstream
                                ? h(Segmented, {
                                    value: current === 'disabled' ? 'disabled' : 'resident',
                                    options: ['resident', 'disabled'],
                                    labels: { resident: '内置', disabled: '禁用' },
                                    onChange: next => setToolState(item.name, next),
                                    ariaLabel: `${item.name} 策略（内置自管）`,
                                  })
                                : h(Segmented, {
                                    value: current,
                                    options: ['resident', 'slim', 'deferred', 'disabled'],
                                    disabledOptions: { slim: !slimEligibleRow },
                                    optionTitles: slimDisableTitle ? { slim: slimDisableTitle } : {},
                                    onChange: next => setToolState(item.name, next),
                                    ariaLabel: `${item.name} 策略`,
                                  }),
                        )
                      }),
                    )
                  }),
            ),
            h('p', { style: styles.hint }, '目录仅列工具名与简介，会话内固定不变以保缓存；「内置自管」工具由宿主按需放行，不写入目录。'),
          )
        : null

      const slimEntries = data?.slim?.entries ?? {}
      const slimMaxLength = data?.slim?.maxLength ?? 400
      const slimMinLength = data?.slim?.minLength ?? 80
      const slimMaxAllowed = data?.slim?.maxAllowedLength ?? 1200
      const slimRecommendMin = data?.slim?.recommendMinDesc ?? 600
      const slimEligibleRows = rows.filter(row => !row.stale && row.slimEligible === true)
      // Tab numbers share one basis with the list they open on (全部 = every
      // slim-eligible tool), so the count can never contradict the first paint.
      const slimReadyCount = slimEligibleRows.filter(row => row.slimStatus === 'ready').length
      const slimStaleCount = slimEligibleRows.filter(row => row.slimStatus === 'stale').length
      const slimQueryTerm = slimQuery.trim().toLowerCase()
      const slimVisibleRows = slimEligibleRows.filter(row => {
        if (slimExpanded[row.name] === true) return true
        if (slimFilter === 'pending' && !pendingSlimSet.has(row.name)) return false
        if (slimFilter === 'recommend') {
          const st = draftStateOf(row)
          if (!((row.descriptionChars ?? 0) >= slimRecommendMin && (st === 'resident' || st === 'slim' || row.slimStatus === 'stale'))) {
            return false
          }
        }
        if (slimFilter === 'ready' && row.slimStatus !== 'ready') return false
        if (slimFilter === 'stale' && row.slimStatus !== 'stale') return false
        if (slimQueryTerm.length > 0) {
          const clusterLabel = policyClusterNameByTool.get(row.name) ?? ''
          const savedText = Object.hasOwn(slimEntries, row.name) ? (slimEntries[row.name]?.description ?? '') : ''
          const currentText = Object.hasOwn(slimDrafts, row.name) ? slimDrafts[row.name] : savedText
          if (!row.name.toLowerCase().includes(slimQueryTerm)
            && !clusterLabel.includes(slimQueryTerm)
            && !String(currentText).toLowerCase().includes(slimQueryTerm)
            && !String(row.summary ?? '').toLowerCase().includes(slimQueryTerm)) {
            return false
          }
        }
        return true
      })
      const slimClusters = (() => {
        const byName = new Map(slimVisibleRows.map(row => [row.name, row]))
        const seen = new Set()
        const out = []
        for (const cluster of preset?.tools ?? []) {
          const items = []
          for (const item of cluster.tools ?? []) {
            const row = byName.get(item.name)
            if (row !== undefined && !seen.has(row.name)) {
              seen.add(row.name)
              items.push(row)
            }
          }
          if (items.length > 0) {
            out.push({ id: cluster.id, name: cluster.name ?? cluster.id, tools: items })
          }
        }
        const leftovers = slimVisibleRows.filter(row => !seen.has(row.name))
        if (leftovers.length > 0) out.push({ id: 'other', name: '其他工具', tools: leftovers })
        return out
      })()

      const saveSlimMaxLength = async nextCap => {
        const parsed = Math.round(Number(nextCap))
        if (!Number.isFinite(parsed) || parsed < slimMinLength || parsed > slimMaxAllowed) {
          setMessage({ tone: 'error', text: `单条上限须为 ${slimMinLength}–${slimMaxAllowed} 之间的整数` })
          return
        }
        setSlimBusy(true)
        try {
          await request('/slim-descriptions', { method: 'PUT', body: JSON.stringify({ maxLength: parsed }) })
          if (!alive.current) return
          setSlimLimitInput('')
          const ok = await load()
          if (alive.current && ok) setMessage({ tone: 'ok', text: `精简描述单条上限已更新为 ${parsed} 码点` })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `更新上限失败：${error?.message ?? error}` })
        } finally {
          if (alive.current) setSlimBusy(false)
        }
      }

      const saveSlimEntries = async (targetRows, { alsoCommitPolicy = false } = {}) => {
        const entries = {}
        const missingNames = []
        for (const row of targetRows) {
          const savedText = Object.hasOwn(slimEntries, row.name) ? (slimEntries[row.name]?.description ?? '') : ''
          const rawText = Object.hasOwn(slimDrafts, row.name) ? slimDrafts[row.name] : savedText
          const text = String(rawText ?? '').trim()
          if (text.length === 0) {
            missingNames.push(row.name)
            continue
          }
          const len = Array.from(text).length
          if (len > slimMaxLength) {
            setMessage({ tone: 'error', text: `${row.name} 长度为 ${len} 码点，超过上限 ${slimMaxLength}` })
            return
          }
          entries[row.name] = text
        }
        const savedNames = Object.keys(entries)
        if (savedNames.length === 0) {
          setMessage({ tone: 'error', text: '没有可保存的非空精简描述' })
          return
        }
        if (alsoCommitPolicy && missingNames.length > 0) {
          setMessage({ tone: 'error', text: `以下待精简工具尚未填写文案：${missingNames.join('、')}` })
          return
        }
        setSlimBusy(true)
        try {
          await request('/slim-descriptions', {
            method: 'PUT',
            body: JSON.stringify({ preset: preset?.id, entries }),
          })
          if (!alive.current) return
          setSlimDrafts(previous => {
            const next = { ...previous }
            for (const name of savedNames) delete next[name]
            return next
          })
          if (alsoCommitPolicy && preset !== undefined && draft !== undefined) {
            try {
              await request(`/presets/${encodeURIComponent(preset.id)}`, {
                method: 'PUT',
                body: JSON.stringify(draft),
              })
            } catch (policyError) {
              if (!alive.current) return
              await load()
              if (alive.current) setMessage({ tone: 'error', text: `已保存 ${savedNames.length} 条精简文案，但策略保存失败：${policyError?.message ?? policyError}` })
              return
            }
            if (!alive.current) return
            const ok = await load(preset.id)
            if (!alive.current) return
            setSubTab('policy')
            setFocusedSlimTool(undefined)
            if (ok) setMessage({ tone: 'ok', text: `已批量保存 ${savedNames.length} 条精简文案并生效策略，活动会话将在下一步生效。` })
            return
          }
          const ok = await load()
          if (alive.current && ok) {
            setMessage({
              tone: 'ok',
              text: savedNames.length === 1
                ? `已保存「${savedNames[0]}」精简描述，可在工具列表保存「精简」策略`
                : `已批量保存 ${savedNames.length} 条精简描述`,
            })
          }
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `保存精简描述失败：${error?.message ?? error}` })
        } finally {
          if (alive.current) setSlimBusy(false)
        }
      }

      const saveSlimEntry = async (toolName, rawText) => {
        const text = String(rawText ?? '').trim()
        if (text.length === 0) {
          setMessage({ tone: 'error', text: '精简描述不能为空；如需删除请点击「清空」' })
          return
        }
        const len = Array.from(text).length
        if (len > slimMaxLength) {
          setMessage({ tone: 'error', text: `${toolName} 长度为 ${len} 码点，超过上限 ${slimMaxLength}` })
          return
        }
        setSlimBusy(true)
        try {
          await request('/slim-descriptions', {
            method: 'PUT',
            body: JSON.stringify({ preset: preset?.id, entries: { [toolName]: text } }),
          })
          if (!alive.current) return
          setSlimDrafts(previous => {
            const next = { ...previous }
            delete next[toolName]
            return next
          })
          const ok = await load()
          if (alive.current && ok) setMessage({ tone: 'ok', text: `已保存「${toolName}」精简描述，可在工具列表保存「精简」策略` })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `保存精简描述失败：${error?.message ?? error}` })
        } finally {
          if (alive.current) setSlimBusy(false)
        }
      }

      const clearSlimEntry = async toolName => {
        setSlimBusy(true)
        try {
          await request('/slim-descriptions', {
            method: 'PUT',
            body: JSON.stringify({ preset: preset?.id, entries: { [toolName]: '' } }),
          })
          if (!alive.current) return
          setSlimDrafts(previous => {
            const next = { ...previous }
            delete next[toolName]
            return next
          })
          const ok = await load()
          if (alive.current && ok) setMessage({ tone: 'ok', text: `已清空「${toolName}」精简描述` })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `清空精简描述失败：${error?.message ?? error}` })
        } finally {
          if (alive.current) setSlimBusy(false)
        }
      }

      const draftSlimTools = async names => {
        if (!Array.isArray(names) || names.length === 0) return
        setSlimBusy(true)
        setSlimProgress(`起草中 0/${names.length}…`)
        let totalCount = 0
        try {
          const CHUNK_SIZE = 8
          for (let offset = 0; offset < names.length; offset += CHUNK_SIZE) {
            if (!alive.current) return
            const chunk = names.slice(offset, offset + CHUNK_SIZE)
            const result = await request('/slim-descriptions/draft', {
              method: 'POST',
              body: JSON.stringify({ preset: preset?.id, names: chunk, maxLength: slimMaxLength }),
            })
            if (!alive.current) return
            const nextDrafts = result?.drafts ?? {}
            const chunkCount = Object.keys(nextDrafts).length
            totalCount += chunkCount
            if (chunkCount > 0) {
              setSlimDrafts(previous => ({ ...previous, ...nextDrafts }))
            }
            setSlimProgress(`起草中 ${Math.min(offset + chunk.length, names.length)}/${names.length}…`)
          }
          if (alive.current) {
            setMessage({
              tone: 'ok',
              text: totalCount > 0
                ? `已为 ${totalCount} 个工具生成候选精简文案，核对后点击「保存全部文案」或「保存文案并生效策略」`
                : '未生成候选文案',
            })
          }
        } catch (error) {
          if (alive.current) {
            const partial = totalCount > 0 ? `（前 ${totalCount} 项已填入草稿）` : ''
            setMessage({ tone: 'error', text: `AI 起草精简描述失败${partial}：${error?.message ?? error}` })
          }
        } finally {
          if (alive.current) {
            setSlimBusy(false)
            setSlimProgress('')
          }
        }
      }

      const slimRowText = row => {
        const savedText = Object.hasOwn(slimEntries, row.name) ? (slimEntries[row.name]?.description ?? '') : ''
        return Object.hasOwn(slimDrafts, row.name) ? slimDrafts[row.name] : savedText
      }
      const slimSavableVisibleRows = slimVisibleRows.filter(row => {
        const savedText = Object.hasOwn(slimEntries, row.name) ? (slimEntries[row.name]?.description ?? '') : ''
        const text = String(slimRowText(row) ?? '').trim()
        if (text.length === 0 || Array.from(text).length > slimMaxLength) return false
        const hasUnsavedChange = Object.hasOwn(slimDrafts, row.name)
          && String(slimDrafts[row.name] ?? '').trim() !== String(savedText ?? '').trim()
        return hasUnsavedChange || row.slimStatus !== 'ready'
      })
      const pendingSlimAllValid = pendingSlimRows.length > 0 && pendingSlimRows.every(row => {
        const text = String(slimRowText(row) ?? '').trim()
        return text.length > 0 && Array.from(text).length <= slimMaxLength
      })

      const isSlimRowExpanded = name => slimExpanded[name] === true
        || (slimExpanded[name] !== false && (focusedSlimTool === name || slimFilter === 'pending'))
      const toggleSlimRow = name => {
        const next = !isSlimRowExpanded(name)
        setSlimExpanded(previous => ({ ...previous, [name]: next }))
      }
      const anySlimExpanded = slimVisibleRows.some(row => isSlimRowExpanded(row.name))
      const toggleExpandAllSlim = () => {
        const nextVal = !anySlimExpanded
        setSlimExpanded(previous => {
          const next = { ...previous }
          for (const row of slimVisibleRows) next[row.name] = nextVal
          return next
        })
      }

      const chooseSlimDraftRoute = async event => {
        const raw = event.target.value
        setDraftRouting(true)
        setMessage(undefined)
        try {
          const reply = raw === ''
            ? await request('/draft-route', { method: 'PUT', body: JSON.stringify({ reset: true }) })
            : await request('/draft-route', { method: 'PUT', body: raw })
          if (!alive.current) return
          setDraftPlan(previous => ({ ...previous, ...(reply?.draft ?? {}) }))
          const fallback = draftRouteLabel(reply?.draft?.source)
          setMessage({
            tone: 'ok',
            text: reply?.reset === true
              ? `起草模型已重置为「${fallback}」。`
              : `起草模型已改为 ${reply?.route?.provider ?? draftPlan.provider} / ${reply?.route?.model ?? draftPlan.model}。`,
          })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `保存起草模型失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) setDraftRouting(false)
        }
      }

      const slimDraftableRows = slimVisibleRows.filter(r => r.slimStatus !== 'ready')
      const slimView = h('div', {
        className: 'dsh-tg-pane',
        'data-pane': 'slim',
        id: 'dsh-tg-panel-slim',
        role: 'tabpanel',
        'aria-labelledby': 'dsh-tg-tab-slim',
        style: paneStyle('slim', subTab),
      },
        h('div', { className: 'dsh-tg-toolbar' },
          renderSearchBox({
            value: slimQuery,
            onChange: setSlimQuery,
            placeholder: '搜索工具、簇名或文案…',
            ariaLabel: '搜索精简描述工具',
          }),
          h('select', {
            className: 'dsh-tg-select',
            'aria-label': '按精简状态筛选',
            value: slimFilter,
            onChange: event => {
              setSlimFilter(event.target.value)
              setFocusedSlimTool(undefined)
              setSlimExpanded({})
            },
          },
            h('option', { value: 'pending' }, `待补齐（${pendingSlimRows.length}）`),
            h('option', { value: 'recommend' }, `${SLIM_FILTER_LABELS.recommend}（≥${slimRecommendMin} 字）`),
            h('option', { value: 'ready' }, `${SLIM_FILTER_LABELS.ready}（${slimReadyCount}）`),
            h('option', { value: 'stale' }, `${SLIM_FILTER_LABELS.stale}（${slimStaleCount}）`),
            h('option', { value: 'all' }, `全部（${slimEligibleRows.length}）`),
          ),
          h('button', {
            type: 'button',
            className: btnClass(),
            disabled: slimBusy || draftRouting || slimDraftableRows.length === 0,
            // A disabled button with no explanation reads as a bug; name the
            // exact reason it cannot be used right now.
            title: slimBusy
              ? '正在起草，请等待本批返回'
              : draftRouting
                ? '正在切换起草模型，切换完成后即可起草'
                : slimDraftableRows.length === 0
                  ? '当前筛选下没有需要起草的工具（已有文案的无需重写）'
                  : `为当前筛选下 ${slimDraftableRows.length} 个尚无文案的工具起草精简描述`,
            onClick: () => void draftSlimTools(slimDraftableRows.map(r => r.name)),
          }, slimBusy && slimProgress ? slimProgress : `批量 AI 起草（${slimDraftableRows.length}）`),
          h('button', {
            type: 'button',
            className: btnClass(slimSavableVisibleRows.length > 0 ? 'primary' : undefined),
            // Drafting must not silently block an unrelated action: only the
            // batch-draft button depends on a settled model route.
            disabled: slimBusy || slimSavableVisibleRows.length === 0,
            title: slimSavableVisibleRows.length === 0
              ? '当前筛选下没有可保存的文案（改动需与已保存内容不同）'
              : `保存当前可见的 ${slimSavableVisibleRows.length} 条未保存精简文案；与起草模型是否就绪无关`,
            onClick: () => void saveSlimEntries(slimSavableVisibleRows),
          }, `保存全部（${slimSavableVisibleRows.length}）`),
        ),
        h('div', { className: 'dsh-tg-config-strip' },
          h('div', { className: 'dsh-tg-field-atom' },
            h('span', null, '单条上限'),
            h('div', { className: 'dsh-tg-seg', role: 'group', 'aria-label': '精简上限预设' },
              [200, 400, 600].map(cap =>
                h('button', {
                  key: cap,
                  type: 'button',
                  className: 'dsh-tg-seg-btn',
                  'aria-pressed': slimMaxLength === cap,
                  disabled: slimBusy,
                  onClick: () => void saveSlimMaxLength(cap),
                }, String(cap)),
              ),
            ),
            h('input', {
              className: 'dsh-tg-input',
              style: { width: '64px', padding: '2px 6px' },
              type: 'number',
              min: slimMinLength,
              max: slimMaxAllowed,
              step: 20,
              'aria-label': '精简描述单条上限',
              value: slimLimitInput !== '' ? slimLimitInput : String(slimMaxLength),
              disabled: slimBusy,
              onChange: event => setSlimLimitInput(event.target.value),
            }),
            h('button', {
              type: 'button',
              className: btnClass(),
              style: { padding: '2px 8px' },
              disabled: slimBusy,
              onClick: () => void saveSlimMaxLength(slimLimitInput !== '' ? slimLimitInput : slimMaxLength),
            }, '应用上限'),
          ),
          renderDraftModelSelect({
            plan: draftPlan,
            routing: draftRouting,
            disabled: slimBusy || busy || summaryBusy,
            ariaLabel: '精简描述起草使用的模型',
            onChange: event => void chooseSlimDraftRoute(event),
          }),
          slimVisibleRows.length > 0
            ? h('div', { className: 'dsh-tg-field-atom' },
                h('button', {
                  type: 'button',
                  className: 'dsh-tg-linkbtn',
                  onClick: toggleExpandAllSlim,
                }, anySlimExpanded ? '全部收起' : '全部展开'),
              )
            : null,
        ),
        pendingSlimRows.length > 0
          ? h('div', { style: { ...styles.alert(TOKEN.warn), display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } },
              h('span', null, `策略草稿中有 ${pendingSlimRows.length} 个工具已选「精简」但尚缺有效文案，补齐后可一次性保存生效。`),
              h('div', { className: 'dsh-tg-row-actions' },
                slimFilter !== 'pending'
                  ? h('button', {
                      type: 'button',
                      className: btnClass(),
                      onClick: () => {
                        setSlimFilter('pending')
                        setSlimQuery('')
                        setFocusedSlimTool(undefined)
                        setSlimExpanded({})
                      },
                    }, `仅看待补齐（${pendingSlimRows.length}）`)
                  : null,
                h('button', {
                  type: 'button',
                  className: btnClass('primary'),
                  disabled: busy || slimBusy || !pendingSlimAllValid,
                  title: pendingSlimAllValid ? '一次性保存所有待补精简文案并提交当前策略' : '请先为全部待补齐工具填写或起草合法长度的精简文案',
                  onClick: () => void saveSlimEntries(pendingSlimRows, { alsoCommitPolicy: true }),
                }, '保存文案并生效策略'),
              ),
            )
          : null,
        h('div', { className: 'dsh-tg-slim-row dsh-tg-tool-head' },
          h('span', { className: 'dsh-tg-col-head' }, '工具'),
          h('span', { className: 'dsh-tg-col-head' }, '精简描述预览（点击行展开编辑）'),
          h('span', { className: 'dsh-tg-num dsh-tg-col-head' }, '字数 / 节省'),
          h('span', { className: 'dsh-tg-col-head', style: { justifySelf: 'end' } }, '状态'),
          h('span', { className: 'dsh-tg-col-head', style: { justifySelf: 'end' } }, '操作'),
        ),
        h('div', { className: 'dsh-tg-cluster-list' },
          slimClusters.length === 0
            ? h('div', { style: { ...styles.hint, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                h('span', null, slimQueryTerm.length > 0
                  ? `没有匹配「${slimQuery.trim()}」的精简工具。`
                  : slimFilter === 'pending'
                    ? `当前策略草稿中没有待补文案的「精简」工具（筛选：${SLIM_FILTER_LABELS.pending}，${pendingSlimRows.length} 项）。`
                    : `当前筛选「${SLIM_FILTER_LABELS[slimFilter] ?? slimFilter}」下没有工具。`),
                slimQueryTerm.length > 0 || slimFilter !== 'all'
                  ? h('button', {
                      type: 'button',
                      className: 'dsh-tg-linkbtn',
                      onClick: () => { setSlimFilter('all'); setSlimQuery('') },
                    }, `清除筛选`)
                  : null,
              )
            : slimClusters.map(cluster => {
                const key = `${preset?.id ?? 'none'}:${cluster.id}`
                // Same rule as the tool list: while searching every match starts
                // expanded, a click is visible and persists past the search.
                const searching = slimQueryTerm.length > 0
                const isCollapsed = searching
                  ? (slimCollapsedInSearch[key] ?? false)
                  : slimCollapsed[key] === true
                return h('div', { key: cluster.id, className: 'dsh-tg-cluster' },
                  h('div', { className: 'dsh-tg-cluster-head' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-tg-cluster-toggle',
                      'aria-expanded': !isCollapsed,
                      onClick: () => {
                        if (searching) {
                          setSlimCollapsedInSearch(previous => ({ ...previous, [key]: !isCollapsed }))
                          setSlimCollapsed(previous => ({ ...previous, [key]: !isCollapsed }))
                        } else {
                          setSlimCollapsed(previous => ({ ...previous, [key]: !isCollapsed }))
                        }
                      },
                    },
                      h('span', { 'aria-hidden': true }, isCollapsed ? '▸' : '▾'),
                      h('span', null, cluster.name),
                      h('span', { style: styles.dim }, `${cluster.tools.length} 个`),
                    ),
                  ),
                  isCollapsed ? null : cluster.tools.map(row => {
                    const savedText = Object.hasOwn(slimEntries, row.name) ? (slimEntries[row.name]?.description ?? '') : ''
                    const val = Object.hasOwn(slimDrafts, row.name) ? slimDrafts[row.name] : savedText
                    const len = Array.from(String(val).trim()).length
                    const over = len > slimMaxLength
                    const origChars = row.descriptionChars ?? 0
                    const savedPct = origChars > 0 && len > 0 ? Math.round(Math.max(0, origChars - len) / origChars * 100) : 0
                    const isFocused = focusedSlimTool === row.name
                    const isPending = pendingSlimSet.has(row.name)
                    const expanded = isSlimRowExpanded(row.name)
                    const statusBadge = row.slimStatus === 'ready'
                      ? h('span', { style: styles.badge(TOKEN.ok) }, '已就绪')
                      : row.slimStatus === 'stale'
                        ? h('span', { style: styles.badge(TOKEN.warn) }, '原文已变更')
                        : h('span', { style: styles.badge(TOKEN.muted) }, '待编写')
                    return h('div', {
                      key: row.name,
                      'data-slim-row': row.name,
                      style: isFocused ? { boxShadow: `inset 2px 0 0 ${TOKEN.warn}` } : undefined,
                    },
                      h('div', {
                        className: `dsh-tg-slim-row${expanded ? ' is-expanded' : ''}`,
                        // The whole row is a click target, so it must also be a
                        // keyboard target: role/tabIndex plus Enter and Space.
                        role: 'button',
                        tabIndex: 0,
                        'aria-expanded': expanded,
                        onClick: () => {
                          if (!hasActiveTextSelection()) toggleSlimRow(row.name)
                        },
                        onKeyDown: event => {
                          if (event.key !== 'Enter' && event.key !== ' ') return
                          event.preventDefault()
                          if (!hasActiveTextSelection()) toggleSlimRow(row.name)
                        },
                      },
                        h('div', { className: 'dsh-tg-tool-name-cell' },
                          h('span', { className: 'dsh-tg-tool-name', title: row.name }, row.name),
                          isPending ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: '策略草稿待精简' }) : null,
                        ),
                        h('span', {
                          className: `dsh-tg-preview-line${val.trim().length === 0 ? ' is-empty' : ''}`,
                          title: val.trim().length > 0 ? val : '暂无精简文案，点击展开编写或 AI 起草',
                        }, val.trim().length > 0 ? val : '暂无精简文案，点击展开编写或 AI 起草…'),
                        h('span', {
                          className: 'dsh-tg-num',
                          style: over ? { color: TOKEN.error } : undefined,
                        }, len > 0 ? `${len}字${origChars > 0 ? ` · 省${savedPct}%` : ''}` : `原 ${origChars}字`),
                        h('div', { className: 'dsh-tg-tool-badges' }, statusBadge),
                        h('div', {
                          className: 'dsh-tg-row-actions',
                          onClick: event => event.stopPropagation(),
                        },
                          h('button', {
                            type: 'button',
                            className: btnClass(),
                            style: { padding: '2px 7px', fontSize: '11px' },
                            disabled: slimBusy || draftRouting,
                            onClick: () => {
                              setSlimExpanded(previous => ({ ...previous, [row.name]: true }))
                              void draftSlimTools([row.name])
                            },
                          }, 'AI 起草'),
                          h('button', {
                            type: 'button',
                            className: btnClass(),
                            style: { padding: '2px 7px', fontSize: '11px' },
                            'aria-label': `${expanded ? '收起' : '编辑'} ${row.name} 精简描述`,
                            'aria-expanded': expanded,
                            onClick: () => toggleSlimRow(row.name),
                          }, expanded ? '收起' : '编辑'),
                        ),
                      ),
                      expanded
                        ? h('div', { className: 'dsh-tg-inline-editor' },
                            h('div', { style: styles.spread },
                              h('span', { style: styles.dim }, `原顶层描述 ${origChars} 字（上限 ${slimMaxLength} 码点）`),
                              h('span', { style: { ...styles.dim, color: over ? TOKEN.error : TOKEN.muted } },
                                `${len} / ${slimMaxLength} 码点`
                                + (origChars > 0 && len > 0
                                  ? ` · 省 ${Math.max(0, origChars - len)} 字（${savedPct}%）`
                                  : ''),
                              ),
                            ),
                            h('textarea', {
                              className: 'dsh-tg-textarea',
                              rows: 3,
                              'aria-label': `${row.name} 精简描述`,
                              placeholder: `手动输入或点击「AI 起草」生成精简描述（上限 ${slimMaxLength} 码点）…`,
                              value: val,
                              disabled: slimBusy,
                              onChange: event => setSlimDrafts(previous => ({ ...previous, [row.name]: event.target.value })),
                            }),
                            h('div', { style: { ...styles.row, justifyContent: 'flex-end' } },
                              savedText.length > 0
                                ? h('button', {
                                    type: 'button',
                                    className: btnClass(),
                                    disabled: slimBusy,
                                    onClick: () => void clearSlimEntry(row.name),
                                  }, '清空')
                                : null,
                              h('button', {
                                type: 'button',
                                className: btnClass('primary'),
                                disabled: slimBusy || len === 0 || over,
                                onClick: () => void saveSlimEntry(row.name, val),
                              }, '保存文案'),
                            ),
                          )
                        : null,
                    )
                  }),
                )
              }),
        ),
      )

      const summaryView = h('div', {
        className: 'dsh-tg-pane',
        'data-pane': 'summaries',
        id: 'dsh-tg-panel-summaries',
        role: 'tabpanel',
        'aria-labelledby': 'dsh-tg-tab-summaries',
        style: paneStyle('summaries', subTab),
      },
        inSummaryView && dirty
          ? h('div', { style: styles.alert(TOKEN.warn) },
              `当前展示已保存的 ${deferredSaved.length} 项；「工具列表」改动保存后同步。`)
          : null,
        // Remount on preset switch: the studio owns per-preset busy/progress
        // state and an unmount cancels its in-flight writers instead of
        // letting one preset's result land under another preset's tab.
        h(SummaryStudio, {
          key: preset?.id ?? 'none',
          preset,
          rows,
          catalog: preset?.catalog,
          actionsRef: summaryActions,
          drafts: preset === undefined ? {} : (summaryDraftsByPreset[preset.id] ?? {}),
          resets: preset === undefined ? {} : (summaryResetsByPreset[preset.id] ?? {}),
          clusterDrafts: preset === undefined ? {} : (clusterHintDraftsByPreset[preset.id] ?? {}),
          clusterResets: preset === undefined ? {} : (clusterHintResetsByPreset[preset.id] ?? {}),
          onUpdateDrafts: next => {
            if (preset === undefined) return
            setSummaryDraftsByPreset(previous => ({
              ...previous,
              [preset.id]: typeof next === 'function' ? next(previous[preset.id] ?? {}) : next,
            }))
          },
          onUpdateResets: next => {
            if (preset === undefined) return
            setSummaryResetsByPreset(previous => ({
              ...previous,
              [preset.id]: typeof next === 'function' ? next(previous[preset.id] ?? {}) : next,
            }))
          },
          onUpdateClusterDrafts: next => {
            if (preset === undefined) return
            setClusterHintDraftsByPreset(previous => ({
              ...previous,
              [preset.id]: typeof next === 'function' ? next(previous[preset.id] ?? {}) : next,
            }))
          },
          onUpdateClusterResets: next => {
            if (preset === undefined) return
            setClusterHintResetsByPreset(previous => ({
              ...previous,
              [preset.id]: typeof next === 'function' ? next(previous[preset.id] ?? {}) : next,
            }))
          },
          onBusyChange: setSummaryBusy,
          onDirtyChange: reportSummaryDirty,
          sharedPlan: draftPlan,
          onPlanChange: setDraftPlan,
          onSaved: () => void load(),
        }),
      )

      // Compact B inline scope bar: preset + governance status toggle chip +
      // inline ghost selects for strategy & subagent scope + hover info tooltip.
      const isGovOn = draft !== undefined && draft.mode !== 'passthrough'
      const primaryHint = preset === undefined
        ? '没有可用的预设。'
        : preset.stalePreset
          ? '该预设已不在当前注册表中，其策略不参与任何裁剪。'
          : subagentField !== null
            ? (SUBAGENT_HINTS[draft.subagents ?? 'fork-only'] ?? SUBAGENT_HINTS['fork-only'])
            : MODE_HINTS[draft.mode]
      const ptcNotice = preset !== undefined && !preset.stalePreset && isGovOn && !presetCanIsolate(preset)
        ? (draft.mode === 'preset-only'
            ? 'PTC 预设不支持预设隔离，当前选择会降级为不裁剪'
            : 'PTC 预设不支持仅自带工具隔离')
        : ''
      const modeToggleChip = preset !== undefined && !preset.stalePreset
        ? h('button', {
            type: 'button',
            className: `dsh-tg-status-chip${isGovOn ? ' is-on' : ''}`,
            'aria-label': '切换工具治理',
            'aria-pressed': isGovOn,
            'data-top-mode': isGovOn ? 'on' : 'off',
            disabled: busy,
            title: isGovOn ? '点击关闭工具治理' : '点击开启工具治理',
            onClick: () => setTopMode(!isGovOn),
          },
            h('span', { className: `dsh-tg-status-dot${isGovOn ? ' is-on' : ''}`, 'aria-hidden': true }),
            h('span', null, isGovOn ? TOP_MODE_LABELS.governance : TOP_MODE_LABELS.passthrough),
          )
        : null

      const scopeBar = h('div', { className: 'dsh-tg-scope-inline', 'data-scope-layout': 'compact-b' },
        h('div', { className: 'dsh-tg-scope-inline-left' },
          h('span', { style: styles.dim }, '预设'),
          h('select', {
            className: 'dsh-tg-ghost-select is-preset',
            value: preset?.id ?? '',
            'aria-label': '选择要配置的 Agent 预设',
            // Switching while a summary save/draft is in flight would mix the
            // old preset's progress into the new tab; the studio is remounted
            // on switch, so block the switch instead of losing that work.
            disabled: summaryBusy || slimBusy || busy,
            title: (summaryBusy || slimBusy || busy) ? '保存或起草进行中，完成后可切换预设' : undefined,
            onChange: event => {
              setActiveId(event.target.value)
              setQuery('')
              setSlimQuery('')
              setSlimExpanded({})
              setFocusedSlimTool(undefined)
              // A preset switch starts each view on its full list, matching the
              // default open state; a pending-only filter would land elsewhere
              // on an unexplained empty list.
              setSlimFilter('all')
              // A status filter is preset-scoped: carrying it across a switch
              // lands the new preset on an unexplained empty list.
              setFilter('all')
              setMessage(undefined)
            },
          },
            presets.map(item => {
              const itemDirty = policyDirtyOf(item) || summaryDirtyByPreset[item.id] === true || slimDirtyOf(item)
              const itemDraft = drafts[item.id] ?? draftFromPreset(item)
              return h('option', { key: item.id, value: item.id },
                `${presetLabel(item)}`
                + `${item.broken ? '（损坏）' : ''}${item.stalePreset ? '（已失效）' : ''}${itemDirty ? ' *' : ''}`)
            }),
          ),
          modeToggleChip !== null ? h('span', { className: 'dsh-tg-vsep', 'aria-hidden': true }) : null,
          modeToggleChip,
          strategyField,
          subagentField,
        ),
        h('div', { className: 'dsh-tg-scope-inline-right' },
          otherDirty > 0
            ? h('button', {
                type: 'button',
                className: 'dsh-tg-pill dsh-tg-pill-action',
                disabled: summaryBusy || slimBusy || busy,
                title: firstOtherDirty === undefined
                  ? '切换到留有未保存草稿的预设'
                  : `切换到「${presetLabel(firstOtherDirty)}」处理未保存草稿`,
                onClick: () => {
                  if (firstOtherDirty !== undefined) switchPreset(firstOtherDirty.id)
                },
              },
                h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true }),
                `另有 ${otherDirty} 个预设未保存`,
                firstOtherDirty === undefined ? null : h('span', { 'aria-hidden': true }, ' →'),
              )
            : null,
          h('span', {
            className: 'dsh-tg-info-tip',
            tabIndex: 0,
            role: 'note',
            'aria-label': ptcNotice ? `${primaryHint}（${ptcNotice}）` : primaryHint,
          },
            'i',
            h('span', {
              className: 'dsh-tg-info-pop',
              ...(subagentField !== null ? { 'data-subagent-hint': draft.subagents ?? 'fork-only' } : {}),
            }, ptcNotice ? `${primaryHint}（${ptcNotice}）` : primaryHint),
          ),
        ),
      )

      /**
       * Independent analytics view (v3, plan A). Everything is derived from
       * the existing `/state` payload: the selector is decoupled from the
       * editing preset and also lists passthrough / preset-only presets, so
       * their potential savings stay visible.
       */
      const renderStats = () => {
        const active = presets.filter(item => !item.stalePreset)
        const scope = statsScope === 'all' || active.some(item => item.id === statsScope) ? statsScope : 'all'
        const draftOf = item => drafts[item.id] ?? draftFromPreset(item)
        const dirtyOf = item => policyDirtyOf(item) || summaryDirtyByPreset[item.id] === true
        const statsOf = item => presetStats(item, draftOf(item))

        const selector = h('div', { className: 'dsh-tg-scope-inline' },
          h('div', { className: 'dsh-tg-scope-inline-left' },
            h('span', { style: styles.dim }, '分析对象'),
            h('select', {
              className: 'dsh-tg-ghost-select is-preset',
              value: scope,
              'aria-label': '选择统计分析的 Agent 预设',
              onChange: event => setStatsScope(event.target.value),
            },
              h('option', { value: 'all' }, `全部预设对比（${active.length}）`),
              active.map(item => h('option', { key: item.id, value: item.id },
                `${presetLabel(item)} · ${MODE_LABELS[draftOf(item).mode] ?? draftOf(item).mode}${dirtyOf(item) ? ' *' : ''}`)),
            ),
          ),
          scope === 'all'
            ? null
            : h('button', {
                type: 'button',
                className: btnClass(),
                onClick: () => {
                  setActiveId(scope)
                  setQuery('')
                  setSlimQuery('')
                  setSlimExpanded({})
                  setFocusedSlimTool(undefined)
                  // A preset switch starts each view on its full list, matching
                  // the default open state; a pending-only filter would land
                  // elsewhere on an unexplained empty list.
                  setSlimFilter('all')
                  setFilter('all')
                  setMessage(undefined)
                  setSubTab('policy')
                  setTopTab('config')
                },
              }, '配置该预设 →'),
        )

        const allView = () => {
          const items = active.map(item => ({ preset: item, stats: statsOf(item), dirty: dirtyOf(item) }))
          const best = items.slice().sort((a, b) => b.stats.trueSaving - a.stats.trueSaving)[0]
          const cropped = items.filter(entry => entry.stats.mode !== 'passthrough').length
          return h(React.Fragment, null,
            h('div', { className: 'dsh-tg-stats-kpis' },
              h('div', { className: 'dsh-tg-stat' },
                h('span', { className: 'dsh-tg-stat-val' }, String(active.length)),
                h('span', { className: 'dsh-tg-stat-label' }, '活跃预设总数')),
              h('div', { className: 'dsh-tg-stat' },
                h('span', { className: 'dsh-tg-stat-val' }, `${cropped} / ${active.length}`),
                h('span', { className: 'dsh-tg-stat-label' }, '已启用裁剪')),
              h('div', { className: 'dsh-tg-stat accent' },
                h('span', { className: 'dsh-tg-stat-val brand' }, `${Math.round((best?.stats.trueSaving ?? 0) * 100)}%`),
                h('span', { className: 'dsh-tg-stat-label' }, `最高真实净节省${best === undefined ? '' : `（${presetLabel(best.preset)}）`}`)),
            ),
            items.length === 0
              ? h('p', { style: styles.hint }, '没有活跃的预设。')
              : h('div', { className: 'dsh-tg-table-wrap' },
                  h('table', { className: 'dsh-tg-table' },
                    h('thead', null, h('tr', null,
                      h('th', { scope: 'col' }, 'Agent 预设'),
                      h('th', { scope: 'col' }, '模式'),
                      h('th', { scope: 'col', className: 'num' }, '常驻工具数'),
                      h('th', { scope: 'col', className: 'num' }, '常驻字符'),
                      h('th', { scope: 'col', className: 'num' }, '目录开销'),
                      h('th', { scope: 'col', className: 'num' }, '真实净节省'),
                      h('th', { scope: 'col', className: 'num' }, '操作'),
                    )),
                    h('tbody', null, items.map(entry => {
                      const pct = Math.round(entry.stats.trueSaving * 100)
                      return h('tr', { key: entry.preset.id },
                        h('td', null,
                          h('strong', null, presetLabel(entry.preset)),
                          entry.preset.broken === true
                            ? h('span', {
                                className: 'dsh-tg-badge warn',
                                style: { marginLeft: '6px' },
                                title: '该预设的注册记录损坏，宿主不会加载它；下面的数字仅按保存的配置推算',
                              }, '损坏')
                            : null,
                          entry.preset.recommendPassthrough === true && entry.preset.broken !== true
                            ? h('span', {
                                className: 'dsh-tg-badge',
                                style: { marginLeft: '6px' },
                                title: '与其它插件存在工具定义冲突，推荐保持直通',
                              }, '建议直通')
                            : null,
                          entry.dirty ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: '含未保存草稿', style: { marginLeft: '5px' } }) : null),
                        h('td', null, h('span', { className: 'dsh-tg-pill' }, MODE_LABELS[entry.stats.mode] ?? entry.stats.mode)),
                        h('td', { className: 'num' }, `${entry.stats.residentCount} / ${entry.stats.activeTotalCount}`),
                        h('td', { className: 'num' }, formatChars(entry.stats.residentChars)),
                        h('td', { className: 'num' }, entry.stats.catalogChars > 0 ? formatChars(entry.stats.catalogChars) : '—'),
                        h('td', { className: 'num' },
                          h('span', { className: 'dsh-tg-minibar' },
                            h('span', { style: { width: `${Math.max(0, Math.min(100, pct))}%` } })),
                          `${pct}%`),
                        h('td', { className: 'num' },
                          h('button', {
                            type: 'button',
                            className: 'dsh-tg-linkbtn',
                            'aria-label': `分析 ${presetLabel(entry.preset)}`,
                            onClick: () => setStatsScope(entry.preset.id),
                          }, '分析')),
                      )
                    })),
                  ),
                ),
            h('p', { style: styles.hint }, '「真实净节省」已扣除按需披露静态目录自身的字符开销；直通模式预设也可点「分析」查看其潜在可折叠的大工具。'),
          )
        }

        const singleView = () => {
          const target = active.find(item => item.id === scope)
          if (target === undefined) return h('p', { style: styles.hint }, '该预设已失效，无法统计。')
          const targetDraft = draftOf(target)
          const stats = presetStats(target, targetDraft)
          const mode = stats.mode
          const rows = (target.rows ?? []).filter(row => !row.stale)
          const keptNames = new Set(target.presetOwn ?? [])
          for (const name of targetDraft.keep ?? []) keptNames.add(name)
          const keptPrefixes = (targetDraft.keepPrefixes ?? []).filter(prefix => typeof prefix === 'string' && prefix.length > 0)
          const stateOf = row => {
            if (mode === 'passthrough') return row.upstream ? 'upstream' : 'resident'
            if (mode === 'preset-only') {
              if (row.upstream) return 'upstream'
              if (row.reserved || row.exempt) return 'resident'
              return keptNames.has(row.name) || keptPrefixes.some(prefix => row.name.startsWith(prefix))
                ? 'resident'
                : 'disabled'
            }
            if (row.upstream) {
              return effectiveState(row, targetDraft.tools) === 'disabled'
                ? 'disabled'
                : 'upstream'
            }
            return effectiveState(row, targetDraft.tools)
          }

          const clusterOf = new Map()
          for (const cluster of target.tools ?? []) {
            for (const tool of cluster.tools ?? []) clusterOf.set(tool.name, { id: cluster.id, name: cluster.name })
          }
          const clusterMap = new Map()
          for (const row of rows) {
            const info = clusterOf.get(row.name) ?? { id: 'other', name: '其他' }
            const entry = clusterMap.get(info.id)
              ?? { id: info.id, name: info.name, count: 0, total: 0, resident: 0, rateSum: 0, rateCount: 0 }
            entry.count += 1
            entry.total += row.chars
            if (stateOf(row) === 'resident') entry.resident += row.chars
            if (typeof row.rate === 'number') {
              entry.rateSum += row.rate
              entry.rateCount += 1
            }
            clusterMap.set(info.id, entry)
          }
          const clusterRows = [...clusterMap.values()].sort((a, b) => b.total - a.total)

          // Two denominators are on purpose, and both are labelled: the stacked
          // bar shows the whole sampled budget (governed + upstream-managed),
          // while 真实净节省 is computed against the governed part only.
          const totalRaw = stats.budgetChars
          const totalAll = Math.max(1, totalRaw)
          const seg = (value, color, title) => h('div', {
            className: 'dsh-tg-stack-seg',
            title,
            style: { width: `${((value / totalAll) * 100).toFixed(2)}%`, background: color },
          })

          const heavy = mode === 'preset-only'
            ? []
            : rows.filter(row => !row.reserved && !row.exempt && !row.upstream
                && stateOf(row) === 'resident'
                && row.chars >= 800
                && (row.rate === null || row.rate === undefined || row.rate < 0.15))
              .sort((a, b) => b.chars - a.chars)
              .slice(0, 4)
          const frequent = mode === 'governance'
            ? rows.filter(row => !row.reserved && !row.exempt && !row.upstream
                && stateOf(row) === 'deferred'
                && typeof row.rate === 'number' && row.rate >= 0.4)
              .slice(0, 3)
            : []

          const diagnostics = h('div', { style: styles.card },
            h('strong', { style: { fontSize: '12px' } }, '优化诊断建议'),
            mode === 'preset-only'
              ? h('p', { style: styles.hint }, '该模式只保留预设自带工具与白名单，没有可调的三态；如需精细裁剪，可切到「治理」模式。')
              : null,
            heavy.length === 0 && frequent.length === 0 && mode !== 'preset-only'
              ? h('p', { style: styles.hint }, '当前未检出明显的大体积低频常驻项或高频折叠项。')
              : null,
            heavy.map(row => h('div', { key: `heavy-${row.name}`, className: 'dsh-tg-diag' },
              h('div', null,
                h('strong', { style: { fontSize: '12px' } }, row.name),
                h('div', { className: 'dsh-tg-diag-meta' }, `定义 ${formatChars(row.chars)} 字符 · 使用率仅 ${formatRate(row.rate)} · 当前常驻`)),
              mode === 'governance'
                ? h('button', { type: 'button', className: btnClass(), onClick: () => patchDraftTool(target.id, row.name, 'deferred') }, '切为按需')
                : h('button', {
                    type: 'button',
                    className: btnClass(),
                    onClick: () => patchDraft(target.id, { mode: 'governance' }),
                  }, '开启治理模式'),
            )),
            frequent.map(row => h('div', { key: `freq-${row.name}`, className: 'dsh-tg-diag' },
              h('div', null,
                h('strong', { style: { fontSize: '12px' } }, row.name),
                h('div', { className: 'dsh-tg-diag-meta' }, `使用率高达 ${formatRate(row.rate)} · 当前按需（可能增加解锁轮次）`)),
              h('button', { type: 'button', className: btnClass(), onClick: () => patchDraftTool(target.id, row.name, 'resident') }, '切为常驻'),
            )),
          )

          const top = [...rows].sort((a, b) => b.chars - a.chars).slice(0, 10)
          const badgeOf = row => {
            const state = stateOf(row)
            if (state === 'upstream') return '内置自管'
            return STATE_LABELS[state] ?? state
          }

          return h(React.Fragment, null,
            dirtyOf(target)
              ? h('div', { style: styles.alert(TOKEN.warn) }, '当前图表基于「策略」中的未保存草稿实时计算；返回策略页可保存或撤销。')
              : null,
            h('div', { className: 'dsh-tg-stats-kpis' },
              h('div', { className: 'dsh-tg-stat' },
                h('span', { className: 'dsh-tg-stat-val' }, formatChars(stats.residentChars)),
                h('span', { className: 'dsh-tg-stat-label' }, `常驻定义字符（${stats.residentCount} / ${stats.activeTotalCount} 项）`)),
              h('div', { className: 'dsh-tg-stat' },
                h('span', { className: 'dsh-tg-stat-val' }, stats.catalogChars > 0 ? formatChars(stats.catalogChars) : '0'),
                h('span', { className: 'dsh-tg-stat-label' }, '目录摘要开销')),
              h('div', { className: 'dsh-tg-stat accent' },
                h('span', { className: 'dsh-tg-stat-val brand' }, `${Math.round(stats.trueSaving * 100)}%`),
                h('span', {
                  className: 'dsh-tg-stat-label',
                  title: '分母为可治理字符（常驻 + 已省 + 按需 + 禁用），不含内置自管——那部分本插件无法裁剪',
                }, '真实净节省（扣目录，不含内置自管）')),
              h('div', { className: 'dsh-tg-stat' },
                h('span', { className: 'dsh-tg-stat-val' }, `${stats.upstreamCount} 项`),
                h('span', { className: 'dsh-tg-stat-label' }, `内置自管 · ${formatChars(stats.upstreamChars)}`)),
            ),
            h('div', { style: styles.card },
              h('strong', { style: { fontSize: '12px' } },
                `字符预算构成（全量 ${formatChars(totalRaw)} 字符 = 可治理 ${formatChars(stats.totalChars)} + 内置自管 ${formatChars(stats.upstreamChars)}）`),
              h('div', {
                className: 'dsh-tg-stack',
                role: 'img',
                'aria-label': '常驻、目录开销、按需折叠、禁用与内置自管占比条',
              },
                seg(stats.residentChars, TOKEN.brand, `常驻 ${formatChars(stats.residentChars)}`),
                seg(stats.catalogChars, TOKEN.muted, `目录开销 ${formatChars(stats.catalogChars)}`),
                seg(stats.deferredChars, TOKEN.okFill, `按需折叠 ${formatChars(stats.deferredChars)}`),
                seg(stats.disabledChars, TOKEN.sub, `禁用 ${formatChars(stats.disabledChars)}`),
                seg(stats.upstreamChars, TOKEN.warnFill, `内置自管 ${formatChars(stats.upstreamChars)}`),
              ),
              h('div', { className: 'dsh-tg-legend' },
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.brand } }), `常驻 ${formatChars(stats.residentChars)}`),
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.muted } }), `目录开销 ${formatChars(stats.catalogChars)}`),
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.okFill } }), `按需已折叠 ${formatChars(stats.deferredChars)}`),
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.sub } }), `禁用 ${formatChars(stats.disabledChars)}`),
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.warnFill } }), `内置自管 ${formatChars(stats.upstreamChars)}`),
              ),
              h('p', { style: styles.hint }, mode === 'governance'
                ? '目录开销按已保存的目录文本计；保存策略后随新的按需集合更新。'
                : '该模式不生成按需目录，目录开销为零。'),
            ),
            diagnostics,
            h('div', { className: 'dsh-tg-table-wrap' },
              h('table', { className: 'dsh-tg-table' },
                h('thead', null, h('tr', null,
                  h('th', { scope: 'col' }, '按工具簇分布'),
                  h('th', { scope: 'col', className: 'num' }, '工具数'),
                  h('th', { scope: 'col', className: 'num' }, '总字符'),
                  h('th', { scope: 'col', className: 'num' }, '常驻字符'),
                  h('th', { scope: 'col', className: 'num' }, '均使用率'),
                )),
                h('tbody', null, clusterRows.map(entry => h('tr', { key: entry.id },
                  h('td', null, entry.name),
                  h('td', { className: 'num' }, String(entry.count)),
                  h('td', { className: 'num' }, formatChars(entry.total)),
                  h('td', { className: 'num' }, formatChars(entry.resident)),
                  h('td', { className: 'num' }, formatRate(entry.rateCount > 0 ? entry.rateSum / entry.rateCount : null)),
                ))),
              ),
            ),
            h('div', { className: 'dsh-tg-table-wrap' },
              h('table', { className: 'dsh-tg-table' },
                h('thead', null, h('tr', null,
                  h('th', { scope: 'col' }, 'Top 10 最占字符工具'),
                  h('th', { scope: 'col', className: 'num' }, '字符数'),
                  h('th', { scope: 'col', className: 'num' }, '使用率'),
                  h('th', { scope: 'col', className: 'num' }, '当前态'),
                )),
                h('tbody', null, top.map(row => h('tr', { key: row.name },
                  h('td', null, h('span', { style: { fontFamily: 'monospace', fontSize: '12px' } }, row.name)),
                  h('td', { className: 'num' }, formatChars(row.chars)),
                  h('td', { className: 'num' }, formatRate(row.rate)),
                  h('td', { className: 'num' }, h('span', { className: 'dsh-tg-pill' }, badgeOf(row))),
                ))),
              ),
            ),
          )
        }

        return h(React.Fragment, null, selector, scope === 'all' ? allView() : singleView())
      }

      /**
       * Initialization wizard (spec v1.29 §2.7.1 item 10; the interactive
       * prototype lives at `docs/ui-demo/settings-panel-demo.html`). Three
       * steps: inventory the environment, pick a conservative per-preset
       * policy, then confirm and write the whole document through one atomic
       * request.
       */
      const renderWizard = () => {
        const reentry = configExists
        const draftOfItem = item => initDraftOf(item)
        const statsOf = item => presetStats(item, draftOfItem(item))
        let before = 0
        let saved = 0
        let governed = 0
        let hasGovernance = false
        for (const item of initTargets) {
          const stats = statsOf(item)
          const itemDraft = draftOfItem(item)
          before += stats.totalChars
          if (itemDraft.mode === 'governance') {
            hasGovernance = true
            governed += 1
            saved += stats.deferredChars + stats.disabledChars
          } else if (itemDraft.mode === 'preset-only') {
            governed += 1
            saved += stats.disabledChars
          }
        }
        const pct = before > 0 ? Math.round((saved / before) * 100) : 0

        let body
        if (wizardStep === 1) {
          if (!scanned) {
            body = h('div', { className: 'dsh-tg-wiz-card' },
              h('strong', null, '当前状态：未初始化（零干预）'),
              h('ul', { style: { margin: 0, paddingLeft: '18px', color: TOKEN.sub, fontSize: '12px', lineHeight: 1.7 } },
                h('li', null, '尚未生成 tool-governance.json；启动未扫描历史会话，也未预热预设视图。'),
                h('li', null, '所有预设当前保持「直通」：不裁剪工具、不注入 tg_load_tools、不输出目录段。'),
                h('li', null, '先做一次环境盘点，看清各预设的工具占用，再决定启用范围。'),
              ),
              h('div', { style: styles.row },
                h('button', {
                  type: 'button',
                  className: btnClass('primary'),
                  disabled: initBusy,
                  onClick: () => void initScan(),
                }, initBusy ? '正在扫描环境与会话日志…' : '开始环境扫描'),
                h('span', { style: styles.dim }, '只读扫描，不改动任何配置或会话'),
              ),
            )
          } else {
            const scanRows = presets.map(item => {
              const rows = (item.rows ?? []).filter(row => !row.stale)
              const chars = rows.reduce((sum, row) => sum + (row.chars ?? 0), 0)
              const upstream = rows.filter(row => row.upstream).length
              const exempt = rows.filter(row => row.exempt).length
              const rated = rows.filter(row => typeof row.rate === 'number')
              const coverage = rated.length > 0
                ? `${Math.round((rated.reduce((sum, row) => sum + row.rate, 0) / rated.length) * 100)}%`
                : '—'
              return h('div', { key: item.id, className: 'dsh-tg-wiz-scan' },
                h('div', { style: { minWidth: 0 } },
                  h('div', { style: styles.row },
                    h('span', null, presetLabel(item)),
                    upstream > 0 ? h('span', { style: styles.badge(TOKEN.warn) }, `上游 ${upstream}`) : null,
                    exempt > 0 ? h('span', { style: styles.badge(TOKEN.ok) }, `豁免 ${exempt}`) : null,
                  ),
                  h('div', { style: styles.dim }, item.id),
                ),
                h('span', { className: 'dsh-tg-num' }, `${rows.length} 项`),
                h('span', { className: 'dsh-tg-num' }, formatChars(chars)),
                h('span', { className: 'dsh-tg-num dsh-tg-hide-narrow', title: '采样会话中可见该预设工具的会话里，调用过任一工具的平均比例' }, coverage),
              )
            })
            body = h(React.Fragment, null,
              (data?.scan?.sessions ?? 0) === 0
                ? h('div', { style: styles.alert(TOKEN.warn) }, '暂无历史会话日志（0 个采样会话）。向导将按工具定义字符体积给出保守推荐，不影响后续启用。')
                : null,
              h('div', { className: 'dsh-tg-summary-strip' },
                h('span', null, '已盘点 ', h('strong', null, String(presets.length)), ' 个预设 · 历史采样 ', h('strong', null, String(data?.scan?.sessions ?? 0)), ' 个会话'),
                h('button', {
                  type: 'button',
                  className: 'dsh-tg-linkbtn',
                  disabled: initBusy,
                  onClick: () => void initScan(),
                }, initBusy ? '重扫中…' : '重新扫描'),
              ),
              h('div', { className: 'dsh-tg-wiz-card', style: { padding: 0, gap: 0, overflow: 'hidden' } },
                h('div', { className: 'dsh-tg-wiz-scan dsh-tg-wiz-scan-head' },
                  h('span', null, 'Agent 预设'),
                  h('span', { className: 'dsh-tg-num' }, '工具数'),
                  h('span', { className: 'dsh-tg-num' }, '首轮字符'),
                  h('span', { className: 'dsh-tg-num dsh-tg-hide-narrow' }, '命中覆盖'),
                ),
                scanRows,
              ),
            )
          }
        } else if (wizardStep === 2) {
          const cards = initTargets.map(item => {
            const itemDraft = draftOfItem(item)
            const stats = statsOf(item)
            const savingPct = stats.totalChars > 0 ? Math.round(stats.netSaving * 100) : 0
            const previewRows = (item.rows ?? [])
              .filter(row => !row.stale && !row.upstream && itemDraft.tools?.[row.name] === 'deferred')
              .sort((left, right) => (right.chars ?? 0) - (left.chars ?? 0))
            const preview = itemDraft.mode === 'governance' && previewRows.length > 0
              ? h('details', { className: 'dsh-tg-details' },
                  h('summary', null, `展开预览将按需折叠的工具（共 ${previewRows.length} 项）`),
                  h('div', { className: 'dsh-tg-wiz-tools', style: { marginTop: '6px' } },
                    previewRows.slice(0, 8).map(row =>
                      h('span', { key: row.name, className: 'dsh-tg-wiz-tool' }, row.name, h('span', null, formatChars(row.chars ?? 0))))),
                )
              : null
            const blockedCount = presetOnlyBlocked(item.rows ?? [], item.presetOwn, itemDraft).blocked.length
            // 「屏蔽其余全局工具」只在真有可屏蔽项时成立；否则那句话与净省 0% 会互相打架。
            const presetOnlyTail = blockedCount > 0
              ? `屏蔽其余 ${blockedCount} 项全局工具 · 净省 ${savingPct}%`
              : '其余全局工具均由内置自管，本层无需屏蔽'
            const detail = itemDraft.mode === 'governance'
              ? `预计常驻 ${formatChars(stats.residentChars)} 字符 · 按需 ${previewRows.length} 项 · 净省 ${savingPct}%`
              : itemDraft.mode === 'preset-only'
                ? `仅保留预设自带 ${(item.presetOwn ?? []).join('、') || '（无）'} · ${presetOnlyTail}`
                : '保持直通（零干预，不裁剪、不注入装载器）'
            const canIsolate = presetCanIsolate(item)
            const isGov = itemDraft.mode !== 'passthrough'
            const topMode = h('div', {
              className: 'dsh-tg-seg',
              role: 'group',
              'aria-label': `${presetLabel(item)} 是否启用工具治理`,
            },
              [false, true].map(enabled => h('button', {
                key: enabled ? 'on' : 'off',
                type: 'button',
                'data-wiz-top': `${item.id}:${enabled ? 'on' : 'off'}`,
                'aria-pressed': enabled ? isGov : !isGov,
                disabled: initBusy,
                className: 'dsh-tg-seg-btn',
                onClick: () => setWizardTop(item, enabled),
              }, enabled ? TOP_MODE_LABELS.governance : TOP_MODE_LABELS.passthrough)))
            const strategy = !isGov
              ? null
              : canIsolate
                ? h('div', { className: 'dsh-tg-wiz-strategy' },
                    h('span', { style: styles.dim }, '治理方式'),
                    h('div', {
                      className: 'dsh-tg-seg',
                      role: 'group',
                      'aria-label': `${presetLabel(item)} 治理方式`,
                    },
                      ['governance', 'preset-only'].map(mode => h('button', {
                        key: mode,
                        type: 'button',
                        'data-wiz-strat': `${item.id}:${mode}`,
                        'aria-pressed': itemDraft.mode === mode,
                        disabled: initBusy,
                        className: 'dsh-tg-seg-btn',
                        onClick: () => setWizardStrategy(item, mode),
                      }, mode === 'governance' ? '按需加载' : '仅自带工具'))))
                : h('span', { className: 'dsh-tg-wiz-fixed' }, '治理方式：按需加载（PTC 预设不支持预设隔离）')
            return h('div', { key: item.id, className: 'dsh-tg-wiz-card' },
              h('div', { className: 'dsh-tg-wiz-head' },
                h('div', { style: styles.row },
                  h('span', { style: { fontWeight: 600 } }, presetLabel(item)),
                  h('span', { style: styles.badge(itemDraft.mode === 'passthrough' ? TOKEN.muted : TOKEN.ok) },
                    `推荐：${MODE_LABELS[RECOMMENDED_MODES[item.id] ?? 'passthrough']}`),
                ),
                h('div', { className: 'dsh-tg-wiz-modes' }, topMode, strategy),
              ),
              h('div', { style: styles.hint }, detail),
              preview,
            )
          })
          body = h(React.Fragment, null,
            reentry
              ? h('div', { style: styles.alert(TOKEN.brand) }, '已按当前保存策略预填；取消不会改动现有配置。需要恢复出厂保守建议时点「套用保守推荐」。')
              : null,
            h('div', { className: 'dsh-tg-summary-strip' },
              h('span', null,
                '已启用治理 ', h('strong', null, `${governed} / ${initTargets.length}`), ' 个预设 · 预计首轮节省 ',
                h('strong', { className: 'dsh-tg-wiz-save' }, `${pct}%（-${formatChars(saved)} 字符）`)),
              h('div', { style: styles.row },
                h('button', { type: 'button', className: 'dsh-tg-linkbtn', disabled: initBusy, onClick: applyRecommendations }, '套用保守推荐'),
                h('button', { type: 'button', className: 'dsh-tg-linkbtn', disabled: initBusy, onClick: allPassthrough }, '全部直通'),
              ),
            ),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, cards),
          )
        } else {
          const confirmRows = initTargets.map(item => {
            const itemDraft = draftOfItem(item)
            const stats = statsOf(item)
            const effect = itemDraft.mode === 'passthrough'
              ? '零干预（不写裁剪项）'
              : `预计常驻 ${formatChars(stats.residentChars)} · 净省 ${Math.round(stats.netSaving * 100)}%`
            return h('tr', { key: item.id },
              h('td', null, h('strong', null, presetLabel(item)), h('span', { style: { ...styles.dim, marginLeft: '6px' } }, item.id)),
              h('td', null, h('span', { className: 'dsh-tg-pill' }, MODE_LABELS[itemDraft.mode])),
              h('td', null, effect),
            )
          })
          const summarySection = hasGovernance
            ? h('div', { className: 'dsh-tg-wiz-note' },
                h('div', { style: styles.spread },
                  h('strong', null, '目录摘要衔接（零等待生效）'),
                  h('span', { style: styles.badge(TOKEN.ok) }, '内置出厂表 + 规则截断')),
                h('div', { style: styles.hint },
                  '已选「治理」的预设将立即使用内置出厂摘要与确定性边界截断生成静态目录，不在向导内调用模型，避免耗时或缺少模型凭据阻塞初始化。'),
                h('label', { style: { ...styles.row, gap: '6px', cursor: 'pointer' } },
                  h('input', {
                    type: 'checkbox',
                    checked: jumpSummary,
                    onChange: event => setJumpSummary(event.target.checked),
                  }),
                  h('span', null, '启用后自动跳转至「目录摘要」页，便于顺手用模型润色摘要'),
                ),
              )
            : h('div', { style: styles.alert(TOKEN.brand) },
                '当前所有预设均保持直通；确认后将写入空策略，标记已完成初始化并保持零干预。')
          body = h(React.Fragment, null,
            h('div', { className: 'dsh-tg-table-wrap' },
              h('table', { className: 'dsh-tg-table' },
                h('thead', null, h('tr', null,
                  h('th', { scope: 'col' }, 'Agent 预设'),
                  h('th', { scope: 'col' }, '目标模式'),
                  h('th', { scope: 'col' }, '预计效果'),
                )),
                h('tbody', null, confirmRows),
              ),
            ),
            summarySection,
            h('details', { className: 'dsh-tg-details' },
              h('summary', null, `查看将通过 POST /initialize 原子写入的策略预览${reentry ? '（写前自动备份 .bak）' : ''}`),
              h('pre', { className: 'dsh-tg-pre' }, JSON.stringify(initializePayload(initTargets, initDraftOf), null, 2)),
            ),
          )
        }

        const exitButton = reentry
          ? h('button', {
              type: 'button',
              className: 'dsh-tg-linkbtn',
              disabled: initBusy,
              onClick: () => { setWizardOpen(false); setInitDrafts({}); setInitLastGov({}); },
            }, '取消并返回')
          : h('button', {
              type: 'button',
              className: 'dsh-tg-linkbtn',
              disabled: initBusy,
              onClick: () => void skipWizard(),
            }, '跳过，直接进入高级配置')

        const stepPill = (number, label, done) => h('button', {
          type: 'button',
          className: 'dsh-tg-wiz-step',
          'aria-current': wizardStep === number ? 'step' : undefined,
          'data-done': done ? 'true' : undefined,
          disabled: initBusy || (number > 1 && !scanned),
          onClick: () => setWizardStep(number),
        }, h('span', { 'aria-hidden': true }, done ? '✓' : String(number)), h('span', null, label))

        return h('div', {
          style: styles.root,
          'data-tg-scope': '',
          // The wizard takes over the settings pane, so it announces itself as a
          // labelled, modal dialog instead of an unmarked stack of cards.
          role: 'dialog',
          'aria-modal': true,
          'aria-labelledby': 'dsh-tg-wiz-title',
        },
          h('style', null, PANEL_CSS),
          message !== undefined ? h(MessageBar, { message, onClose: () => setMessage(undefined) }) : null,
          h('div', { className: 'dsh-tg-wiz-head' },
            h('div', null,
              h('h3', { className: 'dsh-tg-wiz-title', id: 'dsh-tg-wiz-title' }, reentry ? '工具治理 · 重新运行初始化向导' : '工具治理 · 初始化向导'),
              h('p', { className: 'dsh-tg-wiz-sub' }, reentry
                ? '已按当前保存策略预填；取消不会改动现有配置。'
                : '安装后默认零干预，完成以下 3 步盘点与选择后才会写入配置并生效。'),
            ),
            exitButton,
          ),
          h('div', { className: 'dsh-tg-wiz-steps', role: 'navigation', 'aria-label': '初始化步骤' },
            stepPill(1, '环境盘点', scanned && wizardStep > 1),
            stepPill(2, '初始策略', wizardStep > 2),
            stepPill(3, '确认生效', false),
          ),
          body,
          h('div', { className: 'dsh-tg-wiz-footer' },
            wizardStep === 1
              ? h('span', { style: styles.dim }, '第 1 / 3 步 · 环境盘点')
              : h('button', {
                  type: 'button',
                  className: btnClass(),
                  disabled: initBusy,
                  onClick: () => setWizardStep(wizardStep - 1),
                }, '← 上一步'),
            wizardStep === 3
              ? h('button', {
                  type: 'button',
                  className: btnClass('primary'),
                  disabled: initBusy,
                  onClick: () => commitInit(),
                }, initBusy ? '保存中…' : (reentry ? '保存并更新配置' : '初始化并启用'))
              : h('button', {
                  type: 'button',
                  className: btnClass('primary'),
                  disabled: initBusy || (wizardStep === 1 && !scanned),
                  onClick: () => setWizardStep(wizardStep + 1),
                }, wizardStep === 1 ? '下一步：选择初始策略 →' : '下一步：确认生效 →'),
          ),
        )
      }

      if (showWizard) return renderWizard()

      return h(
        'div',
        { style: styles.root, 'data-tg-scope': '' },
        h('style', null, PANEL_CSS),
        h('div',
          { style: styles.spread },
          h('div', { style: styles.row },
            h('h3', { style: styles.title }, '工具治理'),
            h('span', {
              style: styles.dim,
              title: `采样自最近 ${data?.scan?.sessions ?? 0} 个会话`,
            }, `${data?.scan?.toolCount ?? 0} 工具 · ${formatChars(data?.scan?.totalChars ?? 0)}字`),
            // A refresh that only disables a menu item is invisible; the header
            // states what is happening without stealing focus.
            state.status === 'refreshing'
              ? h('span', { className: 'dsh-tg-badge', role: 'status', 'aria-live': 'polite' }, '刷新中…')
              : null,
          ),
          h('div', { style: styles.row },
            h('button', { type: 'button', className: btnClass(), disabled: busy, onClick: () => void rescan() }, '扫描工具'),
            h('div', { className: 'dsh-tg-more-wrap', ref: moreRef },
              h('button', {
                type: 'button',
                className: btnClass(),
                'aria-label': '更多操作',
                id: 'dsh-tg-more-btn',
                'aria-haspopup': 'menu',
                'aria-controls': 'dsh-tg-more-menu',
                'aria-expanded': moreOpen,
                onClick: () => setMoreOpen(previous => !previous),
              }, '⋯'),
              moreOpen
                ? h('div', { className: 'dsh-tg-more-menu', role: 'menu', id: 'dsh-tg-more-menu' },
                    h('button', {
                      type: 'button',
                      role: 'menuitem',
                      className: 'dsh-tg-more-item',
                      disabled: busy || state.status === 'refreshing',
                      onClick: () => { setMoreOpen(false); void load() },
                    }, '刷新状态'),
                    h('button', {
                      type: 'button',
                      role: 'menuitem',
                      className: 'dsh-tg-more-item',
                      onClick: () => {
                        setMoreOpen(false)
                        setWizardOpen(true)
                        setWizardStep(scanned ? 2 : 1)
                        setInitDrafts({})
                        setInitLastGov({})
                        setJumpSummary(false)
                      },
                    }, '重新运行初始化向导'),
                    close
                      ? h('button', {
                          type: 'button',
                          role: 'menuitem',
                          className: 'dsh-tg-more-item',
                          onClick: () => { setMoreOpen(false); close() },
                        }, '关闭面板')
                      : null,
                  )
                : null,
            ),
          ),
        ),
        warnings.length > 0
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              warnings.map((text, index) => h('div', { key: `${index}-${text}`, style: styles.alert(TOKEN.warn) }, text)))
          : null,
        !configExists
          ? h('div', { style: { ...styles.alert(TOKEN.warn), display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
              h('span', { style: { flex: '1 1 auto' } }, '已跳过初始化且尚未保存配置（tool-governance.json 不存在），所有预设仍保持直通零干预。'),
              h('button', {
                type: 'button',
                className: 'dsh-tg-linkbtn',
                onClick: () => { setWizardOpen(true); setWizardStep(scanned ? 2 : 1); setInitDrafts({}); setInitLastGov({}); },
              }, '启动向导'))
          : null,
        message !== undefined ? h(MessageBar, { message, onClose: () => setMessage(undefined) }) : null,

        h('div', {
          className: 'dsh-tg-top-tabs',
          role: 'tablist',
          'aria-label': '主视图',
          onKeyDown: tablistKeyHandler(TOP_TAB_IDS, topTab, setTopTab),
        },
          h('button', {
            type: 'button',
            role: 'tab',
            id: 'dsh-tg-tab-config',
            'aria-controls': 'dsh-tg-panel-config',
            'data-top-tab': 'config',
            'aria-selected': topTab === 'config',
            tabIndex: topTab === 'config' ? 0 : -1,
            className: 'dsh-tg-top-tab',
            onClick: () => setTopTab('config'),
          },
            '策略',
            anyDirty ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: '存在未保存改动' }) : null,
          ),
          h('button', {
            type: 'button',
            role: 'tab',
            id: 'dsh-tg-tab-stats',
            'aria-controls': 'dsh-tg-panel-stats',
            'data-top-tab': 'stats',
            'aria-selected': topTab === 'stats',
            tabIndex: topTab === 'stats' ? 0 : -1,
            className: 'dsh-tg-top-tab',
            onClick: () => setTopTab('stats'),
          }, '统计'),
        ),

        topTab === 'stats'
          ? h('div', { role: 'tabpanel', id: 'dsh-tg-panel-stats', 'aria-labelledby': 'dsh-tg-tab-stats' }, renderStats())
          : h('div', { role: 'tabpanel', id: 'dsh-tg-panel-config', 'aria-labelledby': 'dsh-tg-tab-config' },
              h(React.Fragment, null,
        scopeBar,
        preset === undefined
          ? h('div', { style: styles.alert(TOKEN.warn) }, '没有可用的预设。')
          : preset.stalePreset
            ? h('div', { style: styles.alert(TOKEN.warn) },
                h('div', null, `预设「${presetLabel(preset)}」已不在当前注册表中，其配置不参与任何裁剪。`),
                h('div', { style: styles.row },
                  h('button', {
                    type: 'button',
                    className: btnClass(),
                    disabled: busy,
                    onClick: () => void cleanStale(),
                  }, '清理该预设的残留配置'),
                ),
              )
            : h(React.Fragment, null,
            // A broken preset still renders its editor — the saved record is
            // editable and may be repaired — but the user is told the host will
            // not load it and that the statistics are a projection.
            preset.broken === true
              ? h('div', { style: styles.alert(TOKEN.warn), role: 'status' },
                  h('div', null, `预设「${presetLabel(preset)}」的注册记录已损坏，宿主不会加载它。`),
                  h('div', { style: styles.dim }, '下方策略仍可编辑与保存，但只有在预设恢复后才会生效；统计页该行的数字为推算值，不代表实际生效。'),
                )
              : null,
            draft.mode === 'governance'
              ? h(React.Fragment, null,
                  h('div', { className: 'dsh-tg-subnav' },
                    h('div', { className: 'dsh-tg-subnav-row' },
                      h('div', {
                        className: 'dsh-tg-subtabs',
                        role: 'tablist',
                        'aria-label': '治理子视图',
                        onKeyDown: tablistKeyHandler(SUB_TAB_IDS, subTab, id => {
                          setSubTab(id)
                          if (id === 'slim' && pendingSlimRows.length > 0) setSlimFilter('pending')
                        }),
                      },
                        h('button', {
                          type: 'button',
                          role: 'tab',
                          id: 'dsh-tg-tab-policy',
                          'aria-controls': 'dsh-tg-panel-policy',
                          'aria-selected': subTab === 'policy',
                          tabIndex: subTab === 'policy' ? 0 : -1,
                          className: 'dsh-tg-subtab',
                          onClick: () => setSubTab('policy'),
                        },
                          '工具列表',
                          dirty ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: '策略未保存' }) : null,
                        ),
                        h('button', {
                          type: 'button',
                          role: 'tab',
                          id: 'dsh-tg-tab-slim',
                          'aria-controls': 'dsh-tg-panel-slim',
                          'aria-selected': subTab === 'slim',
                          tabIndex: subTab === 'slim' ? 0 : -1,
                          className: 'dsh-tg-subtab',
                          onClick: () => {
                            setSubTab('slim')
                            if (pendingSlimRows.length > 0) setSlimFilter('pending')
                          },
                        },
                          `精简描述（${slimEligibleRows.length}）`,
                          pendingSlimRows.length > 0
                            ? h('span', { style: { ...styles.badge(TOKEN.warn), marginLeft: '4px' } }, `待补 ${pendingSlimRows.length}`)
                            : null,
                        ),
                        h('button', {
                          type: 'button',
                          role: 'tab',
                          id: 'dsh-tg-tab-summaries',
                          'aria-controls': 'dsh-tg-panel-summaries',
                          'aria-selected': subTab === 'summaries',
                          tabIndex: subTab === 'summaries' ? 0 : -1,
                          className: 'dsh-tg-subtab',
                          onClick: () => setSubTab('summaries'),
                        },
                          `按需目录（${deferredSaved.length}）`,
                          activeSummaryDirty ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: '摘要未保存' }) : null,
                        ),
                      ),
                      h('button', { type: 'button', className: 'dsh-tg-linkbtn', onClick: () => jumpToStats(preset.id) }, '查看统计 →'),
                    ),
                    compactSummary,
                  ),
                  liveMetrics.residentCount > SPARSE_MODEL_RESIDENT_SOFT_CAP
                    ? h('div', {
                        style: styles.alert(TOKEN.warn),
                        role: 'status',
                        'data-resident-soft-cap': 'true',
                      }, `提示：当前常驻暴露工具数为 ${liveMetrics.residentCount} 项（超过 ${SPARSE_MODEL_RESIDENT_SOFT_CAP} 项建议值），可能影响稀疏/轻量模型的选工具精度；该提示不阻断保存，可直接保存或将低频工具设为「按需」。`)
                    : null,
                  policyView,
                  slimView,
                  summaryView,
                )
              : null,

            draft.mode === 'preset-only'
              ? h('div', { style: styles.card },
                  preset.presetUnsupported
                    ? h('div', { style: styles.alert(TOKEN.warn) }, '该预设使用 PTC 根：无法枚举预设自带绑定，已降级为不裁剪。')
                    : null,
                  modeStats !== undefined
                    ? h('div', { className: 'dsh-tg-summary-strip' },
                        h('span', null,
                          '保留定义 ', h('strong', null, formatChars(modeStats.residentChars)),
                          ' · 将屏蔽 ', h('strong', null, String(residue.blocked.length)), ' 个全局工具（去重后）',
                          ' · 净节省 ', h('strong', null, `${Math.round(modeStats.netSaving * 100)}%`),
                        ),
                        h('button', { type: 'button', className: 'dsh-tg-linkbtn', onClick: () => jumpToStats(preset.id) }, '详细统计 →'),
                      )
                    : null,
                  h('div', { style: styles.row },
                    h('span', { style: { fontWeight: 600 } }, '预设自带工具（只读）'),
                    h('span', { style: styles.dim }, `${preset.presetOwn.length} 个，始终保留`),
                  ),
                  h(Chips, { items: preset.presetOwn }),
                  h('div', { style: styles.row },
                    h('span', { style: { fontWeight: 600 } }, '额外保留（keep）'),
                  ),
                  h(Chips, {
                    items: draft.keep,
                    onRemove: item => updateDraft({ keep: draft.keep.filter(value => value !== item) }),
                  }),
                  h('div', { style: styles.row },
                    h('input', {
                      className: 'dsh-tg-input',
                      style: { flex: '1 1 160px' },
                      placeholder: '输入工具名',
                      'aria-label': '添加额外保留工具名',
                      value: keepInput,
                      onChange: event => setKeepInput(event.target.value),
                      onKeyDown: event => {
                        if (event.key === 'Enter') addKeep(event.currentTarget.value)
                      },
                    }),
                    h('button', { type: 'button', className: btnClass(), onClick: () => addKeep(keepInput) }, '添加'),
                    h('span', { style: styles.dim }, '支持逐个工具名'),
                  ),
                  h('div', { style: styles.row },
                    h('span', { style: { fontWeight: 600 } }, '前缀保留（keepPrefixes）'),
                  ),
                  h(Chips, {
                    items: draft.keepPrefixes,
                    onRemove: item => updateDraft({ keepPrefixes: draft.keepPrefixes.filter(value => value !== item) }),
                  }),
                  h('div', { style: styles.row },
                    h('input', {
                      className: 'dsh-tg-input',
                      style: { flex: '1 1 160px' },
                      placeholder: '例如 maid_ 或 mcp__github__',
                      'aria-label': '添加前缀保留',
                      value: prefixInput,
                      onChange: event => setPrefixInput(event.target.value),
                      onKeyDown: event => {
                        if (event.key === 'Enter') addPrefix(event.currentTarget.value)
                      },
                    }),
                    h('button', { type: 'button', className: btnClass(), onClick: () => addPrefix(prefixInput) }, '添加'),
                    h('span', { style: styles.dim }, '按前缀保留一组工具'),
                  ),
                  h('div', { style: styles.row },
                    h('span', { style: { fontWeight: 600 } }, '将被屏蔽'),
                    h('span', { style: styles.dim }, `${residue.blocked.length} / ${residue.total} 个可裁剪全局工具`),
                  ),
                  h('p', { style: styles.hint }, `屏蔽列表：${residue.blocked.map(row => row.name).join(', ') || '无'}。已纳入 keepPrefixes 前缀并去重；改动对主会话与同预设子代理同时生效。`),
                )
              : null,

            draft.mode === 'passthrough'
              ? h('div', { style: styles.card },
                  h('p', { style: styles.hint }, '直通模式不注册装载器、不改写提示、不裁剪工具；该预设不写入任何工具状态。'),
                  h('p', { style: styles.hint },
                    `当前预计首轮工具定义约 ${formatChars(modeStats?.residentChars ?? 0)} 字符`,
                    `（另含内置自管 ${modeStats?.upstreamCount ?? 0} 项）。`),
                  h('div', { style: styles.row },
                    h('button', {
                      type: 'button',
                      className: 'dsh-tg-linkbtn',
                      onClick: () => jumpToStats(preset.id),
                    }, '在「统计」中查看该预设占用分布 →')),
                )
              : null,

            h('details', { className: 'dsh-tg-details' },
              h('summary', null,
                h('span', { className: 'dsh-tg-details-title', title: policyPath }, `查看配置文件 · ${policyPath}`),
                h('span', {
                  style: { ...styles.dim, flexShrink: 0 },
                  title: data?.config?.updatedAt ? `UTC 完整时间：${data.config.updatedAt}` : undefined,
                }, configExists
                  ? (data?.config?.updatedAt ? `已保存 ${formatSavedAt(data.config.updatedAt)}` : '已保存')
                  : '尚未保存配置'),
              ),
              h('div', { style: { ...styles.dim, wordBreak: 'break-all' } }, policyPath),
              h('pre', { className: 'dsh-tg-pre' }, JSON.stringify({ [preset.id]: draft }, null, 2)),
            ),

            activeDirty
              ? h('div', { className: 'dsh-tg-float-bar', role: 'region', 'aria-label': '未保存改动操作条' },
                  h('div', { style: styles.row },
                    h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true }),
                    h('span', { style: { fontSize: '12px', fontWeight: 500 } },
                      inSummaryView
                        ? '目录未保存'
                        : pendingSlimRows.length > 0
                          ? `策略未保存 · 还有 ${pendingSlimRows.length} 项精简待补文案`
                          : slimDraftDirty && !dirty
                            ? '精简草稿未保存'
                            : dirty && slimDraftDirty
                              ? '策略与精简草稿未保存'
                              : '策略未保存'),
                  ),
                  h('div', { style: styles.row },
                    firstOtherDirty !== undefined
                      ? h('button', {
                          type: 'button',
                          className: 'dsh-tg-linkbtn',
                          disabled: summaryBusy || slimBusy || busy,
                          title: `切换到「${presetLabel(firstOtherDirty)}」处理它的未保存草稿`,
                          onClick: () => switchPreset(firstOtherDirty.id),
                        }, `另有 ${otherDirty} 个预设未保存 →`)
                      : null,
                    h('button', {
                      type: 'button',
                      className: btnClass(),
                      disabled: inSummaryView ? summaryBusy : (busy || slimBusy),
                      onClick: () => {
                        if (inSummaryView) summaryActions.current?.discard?.()
                        else discardPolicy()
                      },
                    }, '撤销'),
                    !inSummaryView && pendingSlimRows.length > 0
                      ? (subTab === 'slim'
                          ? h('button', {
                              type: 'button',
                              className: btnClass('primary'),
                              disabled: busy || slimBusy || !pendingSlimAllValid,
                              title: pendingSlimAllValid ? '一次性保存所有待补精简文案并提交当前策略' : '请先为全部待补齐工具填写或起草合法长度的精简文案',
                              onClick: () => void saveSlimEntries(pendingSlimRows, { alsoCommitPolicy: true }),
                            }, slimBusy ? '保存中…' : '保存文案并生效策略')
                          : h('button', {
                              type: 'button',
                              className: btnClass('primary'),
                              disabled: busy || slimBusy,
                              // The block has an alternative the user may not
                              // know about: undoing those rows needs no copy.
                              title: '补齐这些工具的精简文案后即可保存策略；也可以把对应工具改回「常驻」或「按需」，同样能解除阻塞',
                              onClick: () => openPendingSlim(),
                            }, `去补齐 ${pendingSlimRows.length} 条精简文案 →`))
                      : null,
                    h('button', {
                      type: 'button',
                      className: btnClass(!inSummaryView && pendingSlimRows.length > 0 ? undefined : 'primary'),
                      disabled: inSummaryView ? summaryBusy : (busy || slimBusy || pendingSlimRows.length > 0),
                      title: !inSummaryView && pendingSlimRows.length > 0
                        ? `需先补齐 ${pendingSlimRows.length} 条精简文案后再保存策略`
                        : undefined,
                      onClick: () => {
                        if (inSummaryView) summaryActions.current?.save?.()
                        else void save()
                      },
                    }, (inSummaryView ? summaryBusy : busy) ? '保存中…' : (inSummaryView ? '保存目录' : '保存')),
                  ),
                )
              : null,
          ),
            ),
      ),
      )
    }

    /**
     * Summary editor for the deferred set of the active preset.
     *
     * Overrides are merged per tool on the host; clearing an entry restores the
     * factory summary. Drafting runs on the host so the browser never holds a
     * provider credential. The editor stays mounted while the policy sub-view
     * is shown, so switching sub-views never drops unsaved text; it owns no
     * footer of its own — the panel footer calls the actions published here.
     */
    function SummaryStudio({
      preset,
      rows,
      catalog,
      drafts: controlledDrafts,
      resets: controlledResets,
      clusterDrafts: controlledClusterDrafts,
      clusterResets: controlledClusterResets,
      onUpdateDrafts,
      onUpdateResets,
      onUpdateClusterDrafts,
      onUpdateClusterResets,
      onBusyChange,
      onDirtyChange,
      sharedPlan,
      onPlanChange,
      onSaved,
      actionsRef,
    }) {
      const deferred = useMemo(() => deferredRowsOf(rows), [rows])
      const deferredGroups = useMemo(() => {
        const byName = new Map(deferred.map(item => [item.name, item]))
        const seen = new Set()
        const out = []
        // `/state` exposes the cluster list as `preset.tools`.
        const sourceClusters = Array.isArray(preset?.tools)
          ? preset.tools
          : (Array.isArray(preset?.clusters) ? preset.clusters : [])
        for (const cluster of sourceClusters) {
          const items = []
          for (const tool of cluster.tools ?? []) {
            const row = byName.get(tool.name)
            if (row !== undefined && !seen.has(row.name)) {
              seen.add(row.name)
              items.push(row)
            }
          }
          if (items.length > 0) {
            out.push({
              id: cluster.id,
              name: cluster.name ?? cluster.id,
              builtin: cluster.builtin === true,
              defaultHint: typeof cluster.hint === 'string' ? cluster.hint : '',
              items,
            })
          }
        }
        const leftovers = deferred.filter(item => !seen.has(item.name))
        if (leftovers.length > 0) {
          out.push({ id: 'other', name: '其他工具', builtin: false, defaultHint: '', items: leftovers })
        }
        return out
      }, [deferred, preset?.tools, preset?.clusters])

      const [status, setStatus] = useState('loading')
      const [saved, setSaved] = useState({})
      const [savedClusters, setSavedClusters] = useState({})
      const [collapsedClusters, setCollapsedClusters] = useState({})
      const [collapsedClustersInSearch, setCollapsedClustersInSearch] = useState({})
      // Local fallback when mounted standalone; when hosted inside Panel, the
      // parent owns per-preset drafts and factory resets so unmounting on a
      // tab/mode switch never drops unsaved edits.
      const [localDraftsByPreset, setLocalDraftsByPreset] = useState({})
      const [localResetsByPreset, setLocalResetsByPreset] = useState({})
      const [localClusterDraftsByPreset, setLocalClusterDraftsByPreset] = useState({})
      const [localClusterResetsByPreset, setLocalClusterResetsByPreset] = useState({})
      const [message, setMessage] = useState(undefined)
      const [busy, setBusy] = useState(false)
      const [drafting, setDrafting] = useState(false)
      const [progress, setProgress] = useState(null)
      const [routing, setRouting] = useState(false)
      const [plan, setPlan] = useState({ enabled: false, reason: '' })
      const [previewMode, setPreviewMode] = useState('raw')
      const [previewOpen, setPreviewOpen] = useState(false)
      const [query, setQuery] = useState('')
      const [filter, setFilter] = useState('all')
      const [expandedRows, setExpandedRows] = useState({})
      // A corrupt or partially invalid override file must be visible: silently
      // showing an empty table made the user think their summaries vanished.
      const [loadWarnings, setLoadWarnings] = useState([])
      const alive = useRef(true)

      const drafts = controlledDrafts ?? (localDraftsByPreset[preset?.id] ?? {})
      const resets = controlledResets ?? (localResetsByPreset[preset?.id] ?? {})
      const clusterDrafts = controlledClusterDrafts ?? (localClusterDraftsByPreset[preset?.id] ?? {})
      const clusterResets = controlledClusterResets ?? (localClusterResetsByPreset[preset?.id] ?? {})
      const updateDrafts = useCallback(next => {
        if (typeof onUpdateDrafts === 'function') {
          onUpdateDrafts(next)
          return
        }
        if (preset === undefined) return
        setLocalDraftsByPreset(previous => ({
          ...previous,
          [preset.id]: typeof next === 'function' ? next(previous[preset.id] ?? {}) : next,
        }))
      }, [onUpdateDrafts, preset?.id])
      const updateResets = useCallback(next => {
        if (typeof onUpdateResets === 'function') {
          onUpdateResets(next)
          return
        }
        if (preset === undefined) return
        setLocalResetsByPreset(previous => ({
          ...previous,
          [preset.id]: typeof next === 'function' ? next(previous[preset.id] ?? {}) : next,
        }))
      }, [onUpdateResets, preset?.id])
      const updateClusterDrafts = useCallback(next => {
        if (typeof onUpdateClusterDrafts === 'function') {
          onUpdateClusterDrafts(next)
          return
        }
        if (preset === undefined) return
        setLocalClusterDraftsByPreset(previous => ({
          ...previous,
          [preset.id]: typeof next === 'function' ? next(previous[preset.id] ?? {}) : next,
        }))
      }, [onUpdateClusterDrafts, preset?.id])
      const updateClusterResets = useCallback(next => {
        if (typeof onUpdateClusterResets === 'function') {
          onUpdateClusterResets(next)
          return
        }
        if (preset === undefined) return
        setLocalClusterResetsByPreset(previous => ({
          ...previous,
          [preset.id]: typeof next === 'function' ? next(previous[preset.id] ?? {}) : next,
        }))
      }, [onUpdateClusterResets, preset?.id])
      const overrides = useMemo(() => {
        const out = { ...saved }
        for (const name of Object.keys(resets)) delete out[name]
        return out
      }, [saved, resets])
      const clusterOverrides = useMemo(() => {
        const out = { ...savedClusters }
        for (const id of Object.keys(clusterResets)) delete out[id]
        return out
      }, [savedClusters, clusterResets])

      useEffect(() => () => { alive.current = false }, [])
      useEffect(() => {
        if (typeof onBusyChange === 'function') onBusyChange(busy || drafting)
        return () => {
          if (typeof onBusyChange === 'function') onBusyChange(false)
        }
      }, [busy, drafting, onBusyChange])

      const load = useCallback(async () => {
        try {
          const data = await request('/summaries')
          if (!alive.current) return
          const entries = data?.entries ?? {}
          setSaved(entries)
          setSavedClusters(data?.clusters ?? {})
          const nextPlan = data?.draft ?? { enabled: false, reason: '' }
          setPlan(nextPlan)
          if (typeof onPlanChange === 'function') onPlanChange(nextPlan)
          const warnings = []
          if (data?.corrupt === true) warnings.push('摘要覆盖表损坏或版本不兼容，当前未加载任何覆盖。')
          for (const warning of Array.isArray(data?.warnings) ? data.warnings : []) {
            if (typeof warning === 'string' && warning.length > 0) warnings.push(warning)
          }
          setLoadWarnings(warnings)
          setStatus('ready')
        } catch (error) {
          if (alive.current) {
            setStatus('error')
            setMessage({ tone: 'error', text: `摘要覆盖表读取失败：${String(error?.message ?? error)}` })
          }
        }
      }, [onPlanChange])

      useEffect(() => { void load() }, [load, preset?.id])

      const factoryText = name => {
        const row = deferred.find(item => item.name === name)
        return row?.summary ?? ''
      }
      const defaultHintOf = id => {
        const group = deferredGroups.find(item => item.id === id)
        return group?.defaultHint ?? ''
      }

      const valueOf = name => drafts[name] ?? overrides[name] ?? factoryText(name)
      const hintValueOf = id => clusterDrafts[id] ?? clusterOverrides[id] ?? defaultHintOf(id)

      const effectivePlan = sharedPlan !== undefined && sharedPlan.source !== undefined
        ? { ...plan, ...sharedPlan, options: sharedPlan.options ?? plan.options }
        : plan
      const routeGroups = effectivePlan.options?.groups ?? []

      const chooseRoute = useCallback(async event => {
        const raw = event.target.value
        setRouting(true)
        setMessage(undefined)
        try {
          const data = raw === ''
            ? await request('/draft-route', { method: 'PUT', body: JSON.stringify({ reset: true }) })
            : await request('/draft-route', { method: 'PUT', body: raw })
          if (!alive.current) return
          // The reply carries the effective plan; options stay from the last read.
          setPlan(previous => ({ ...previous, ...(data?.draft ?? {}) }))
          if (typeof onPlanChange === 'function') {
            onPlanChange(previous => ({ ...previous, ...(data?.draft ?? {}) }))
          }
          const fallback = draftRouteLabel(data?.draft?.source)
          setMessage({
            tone: 'ok',
            text: data?.reset === true
              ? `起草模型已重置为「${fallback}」。`
              : `起草模型已改为 ${data?.route?.provider ?? effectivePlan.provider} / ${data?.route?.model ?? effectivePlan.model}。`,
          })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `保存起草模型失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) setRouting(false)
        }
      }, [effectivePlan.provider, effectivePlan.model, onPlanChange])

      const tierPlan = summaryTierPlan(effectivePlan)

      const chooseTier = useCallback(async tier => {
        if (tier === effectivePlan.lengthTier) return
        setRouting(true)
        setMessage(undefined)
        try {
          const data = await request('/draft-tier', { method: 'PUT', body: JSON.stringify({ lengthTier: tier }) })
          if (!alive.current) return
          setPlan(previous => ({ ...previous, ...(data?.draft ?? {}) }))
          if (typeof onPlanChange === 'function') {
            onPlanChange(previous => ({ ...previous, ...(data?.draft ?? {}) }))
          }
          const spec = data?.spec ?? {}
          setMessage({
            tone: 'ok',
            text: `摘要挡位已改为「${spec.label ?? tier}」：${spec.max ?? '?'} 字以内，${spec.batch ?? '?'} 条/批，maxTokens ${spec.maxTokens ?? '?'}。`
              + '下一次起草按新挡位执行，已保存的摘要与当前会话目录不变。',
          })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `保存挡位失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) setRouting(false)
        }
      }, [effectivePlan.lengthTier, onPlanChange])

      // Dirty means "differs from what is stored", not "differs from the
      // factory text": an untouched override is already saved and must not
      // keep the save button enabled.
      const deferredNames = deferred.map(item => item.name)
      const deferredClusterIds = deferredGroups.filter(item => item.id !== 'other').map(item => item.id)
      const dirty = summaryDirty(deferredNames, drafts, overrides, saved, factoryText)
        || clusterHintDirty(deferredClusterIds, clusterDrafts, clusterOverrides, savedClusters, defaultHintOf)

      const draftAll = useCallback(async () => {
        // Prefer tools with nothing typed yet; when every tool already has an
        // override, re-draft them all so a model change can be applied. The
        // host caps one request at the current tier's batch size, so batches
        // are sent in order and the size comes from the same plan the panel
        // renders.
        const batch = tierPlan.spec.batch
        const pending = deferred.filter(item => !drafts[item.name] && !overrides[item.name]).map(item => item.name)
        const targetSet = new Set(pending.length > 0 ? pending : deferred.map(item => item.name))
        if (targetSet.size === 0) {
          setMessage({ tone: 'warn', text: '当前预设没有可起草的工具。' })
          return
        }
        // Pack batches along cluster boundaries so tools of the same cluster
        // are drafted together whenever the cluster fits within one batch.
        const batches = []
        let currentBatch = []
        const flushBatch = () => {
          if (currentBatch.length > 0) {
            batches.push(currentBatch)
            currentBatch = []
          }
        }
        for (const group of deferredGroups) {
          const groupNames = group.items.map(item => item.name).filter(name => targetSet.has(name))
          if (groupNames.length === 0) continue
          if (groupNames.length > batch) {
            flushBatch()
            for (let i = 0; i < groupNames.length; i += batch) {
              batches.push(groupNames.slice(i, i + batch))
            }
            continue
          }
          if (currentBatch.length + groupNames.length > batch) flushBatch()
          currentBatch.push(...groupNames)
        }
        flushBatch()
        const totalBatches = batches.length
        setDrafting(true)
        setMessage(undefined)
        try {
          let filled = 0
          const filledClusterIds = new Set()
          for (let index = 0; index < batches.length; index += 1) {
            setProgress({ current: index + 1, total: totalBatches })
            const data = await request('/summaries/draft', {
              method: 'POST',
              body: JSON.stringify({
                preset: preset.id,
                names: batches[index],
                includeClusterHints: true,
              }),
            })
            if (!alive.current) return
            const patch = {}
            for (const [name, text] of Object.entries(data?.drafts ?? {})) {
              if (typeof text === 'string' && text.length > 0) {
                patch[name] = text
                filled += 1
              }
            }
            // Merge each batch into live drafts so concurrent manual edits survive.
            if (Object.keys(patch).length > 0) {
              updateDrafts(previous => ({ ...previous, ...patch }))
            }
            const clusterPatch = {}
            for (const [clusterId, text] of Object.entries(data?.clusterHints ?? {})) {
              if (typeof text === 'string' && text.length > 0 && !filledClusterIds.has(clusterId)) {
                clusterPatch[clusterId] = truncateCodePoints(text, 80)
                filledClusterIds.add(clusterId)
              }
            }
            if (Object.keys(clusterPatch).length > 0) {
              updateClusterResets(previous => {
                let changed = false
                const next = { ...previous }
                for (const id of Object.keys(clusterPatch)) {
                  if (Object.prototype.hasOwnProperty.call(next, id)) {
                    delete next[id]
                    changed = true
                  }
                }
                return changed ? next : previous
              })
              updateClusterDrafts(previous => ({ ...previous, ...clusterPatch }))
            }
          }
          const filledClusters = filledClusterIds.size
          setMessage(filled > 0 || filledClusters > 0
            ? {
                tone: 'ok',
                text: `已起草 ${filled} 条工具摘要${filledClusters > 0 ? `与 ${filledClusters} 条簇导语` : ''}${pending.length > 0 ? '' : '（含已覆盖项，已重新生成）'}，逐条确认后保存。`,
              }
            : { tone: 'warn', text: '没有可起草的条目，或模型未返回文本。' })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `起草失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) {
            setDrafting(false)
            setProgress(null)
          }
        }
      }, [deferred, deferredGroups, drafts, overrides, preset, tierPlan.spec.batch, updateDrafts, updateClusterDrafts, updateClusterResets])

      /**
       * Re-draft one row only. The host accepts `names: [name]`, so the reply
       * carries that single candidate and every other row keeps its text.
       */
      const redraftOne = useCallback(async name => {
        if (effectivePlan.enabled !== true || busy || drafting) return
        setDrafting(true)
        setProgress({ current: 1, total: 1 })
        setMessage(undefined)
        try {
          const data = await request('/summaries/draft', {
            method: 'POST',
            body: JSON.stringify({ preset: preset.id, names: [name] }),
          })
          if (!alive.current) return
          const text = data?.drafts?.[name]
          if (typeof text === 'string' && text.length > 0) {
            updateDrafts(previous => ({ ...previous, [name]: text }))
            setMessage({ tone: 'ok', text: `已重起草「${name}」，确认后保存。` })
          } else {
            setMessage({ tone: 'warn', text: `模型没有返回「${name}」的文本，该行保持不变。` })
          }
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `重起草失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) {
            setDrafting(false)
            setProgress(null)
          }
        }
      }, [effectivePlan.enabled, busy, drafting, preset, updateDrafts])

      /**
       * Re-draft one cluster's routing hint only. Sends up to one batch of the
       * cluster's tools with `includeClusterHints: true` and applies only the
       * returned cluster hint so per-tool summaries stay untouched.
       */
      const redraftClusterHint = useCallback(async group => {
        if (effectivePlan.enabled !== true || busy || drafting || !group || group.id === 'other') return
        const fullGroup = deferredGroups.find(item => item.id === group.id) ?? group
        const names = (fullGroup.items ?? []).slice(0, tierPlan.spec.batch).map(item => item.name)
        if (names.length === 0) return
        setDrafting(true)
        setProgress({ current: 1, total: 1 })
        setMessage(undefined)
        try {
          const data = await request('/summaries/draft', {
            method: 'POST',
            body: JSON.stringify({ preset: preset.id, names, includeClusterHints: true }),
          })
          if (!alive.current) return
          const text = data?.clusterHints?.[group.id]
          if (typeof text === 'string' && text.trim().length > 0) {
            updateClusterResets(previous => {
              if (!Object.prototype.hasOwnProperty.call(previous, group.id)) return previous
              const next = { ...previous }
              delete next[group.id]
              return next
            })
            updateClusterDrafts(previous => ({ ...previous, [group.id]: truncateCodePoints(text, 80) }))
            setMessage({ tone: 'ok', text: `已重起草「${group.name}」簇导语，确认后保存。` })
          } else {
            setMessage({ tone: 'warn', text: `模型没有返回「${group.name}」的簇导语，当前内容保持不变。` })
          }
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `重起草簇导语失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) {
            setDrafting(false)
            setProgress(null)
          }
        }
      }, [effectivePlan.enabled, busy, drafting, preset, deferredGroups, tierPlan.spec.batch, updateClusterDrafts, updateClusterResets])

      const save = useCallback(async () => {
        if (busy || drafting) return
        setBusy(true)
        setMessage(undefined)
        try {
          // Send only this preset's differences so the host can merge them into
          // the shared table without dropping other presets' overrides.
          const { entries, remove } = summarySavePlan(deferredNames, drafts, overrides, saved, factoryText)
          const { clusters, removeClusters } = clusterHintSavePlan(
            deferredClusterIds,
            clusterDrafts,
            clusterOverrides,
            savedClusters,
            defaultHintOf,
          )
          const payload = { entries, remove }
          if (Object.keys(clusters).length > 0) payload.clusters = clusters
          if (removeClusters.length > 0) payload.removeClusters = removeClusters
          const data = await request('/summaries', { method: 'PUT', body: JSON.stringify(payload) })
          if (!alive.current) return
          const next = data?.entries ?? {}
          setSaved(next)
          setSavedClusters(data?.clusters ?? savedClusters)
          updateDrafts({})
          updateResets({})
          updateClusterDrafts({})
          updateClusterResets({})
          const changedCount = Object.keys(entries).length + Object.keys(clusters).length
          const removedCount = remove.length + removeClusters.length
          setMessage({
            tone: 'ok',
            text: changedCount === 0 && removedCount === 0
              ? '没有需要保存的改动。'
              : `已保存目录覆盖（修改 ${changedCount} 项，删除 ${removedCount} 项）；当前会话目录保持冻结，新会话生效。`,
          })
          // Re-read /state so the catalog preview reflects the saved text.
          if (typeof onSaved === 'function') onSaved()
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: `保存失败：${String(error?.message ?? error)}` })
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [
        busy,
        drafting,
        deferredNames,
        deferredClusterIds,
        drafts,
        overrides,
        saved,
        clusterDrafts,
        clusterOverrides,
        savedClusters,
        onSaved,
        updateDrafts,
        updateResets,
        updateClusterDrafts,
        updateClusterResets,
      ])

      const discard = useCallback(() => {
        updateDrafts({})
        updateResets({})
        updateClusterDrafts({})
        updateClusterResets({})
        setMessage({ tone: 'warn', text: '已放弃目录摘要的未保存改动。' })
      }, [updateDrafts, updateResets, updateClusterDrafts, updateClusterResets])

      useEffect(() => {
        if (typeof onDirtyChange === 'function') onDirtyChange(dirty)
        // Unmounting (mode switch, sub-view switch) must clear the dirty dot
        // for the preset it was reported for; otherwise the dot outlives the
        // editor that raised it.
        return () => {
          if (typeof onDirtyChange === 'function') onDirtyChange(false)
        }
      }, [dirty, onDirtyChange, preset?.id])

      useEffect(() => {
        if (actionsRef !== null && typeof actionsRef === 'object') actionsRef.current = { save, discard, dirty }
      }, [actionsRef, save, discard, dirty])

      if (status === 'loading') return h('p', { style: styles.hint }, '正在读取摘要覆盖表…')
      const warningBanner = loadWarnings.length === 0
        ? null
        : h('div', { style: styles.alert(TOKEN.warn) }, loadWarnings.join(' '))
      // A failed read is not an empty catalog: say so and offer a retry,
      // otherwise the user sees "目录为空" and assumes their overrides vanished.
      if (status === 'error') {
        return h('div', { style: styles.card },
          message !== undefined ? h(MessageBar, { message, onClose: () => setMessage(undefined) }) : null,
          h('div', { style: styles.row },
            h('button', { type: 'button', className: btnClass(), onClick: () => { setStatus('loading'); void load() } }, '重试'),
          ),
        )
      }
      if (deferred.length === 0) return h('div', null, warningBanner, h('p', { style: styles.hint }, '当前预设没有已保存的按需披露工具，目录为空。'))

      const queryTerm = query.trim().toLowerCase()
      const overriddenCount = deferred.filter(item => valueOf(item.name).trim() !== factoryText(item.name)).length
      const isItemDirtyOf = item => {
        const stored = typeof saved[item.name] === 'string' ? saved[item.name] : factoryText(item.name)
        return valueOf(item.name).trim() !== stored.trim()
      }
      const dirtyItemCount = deferred.filter(isItemDirtyOf).length
      const visibleGroups = deferredGroups.map(group => {
        const hintText = group.id === 'other' ? '' : hintValueOf(group.id)
        const storedHint = typeof savedClusters[group.id] === 'string' ? savedClusters[group.id] : group.defaultHint
        const isHintDirty = group.id !== 'other' && hintText.trim() !== storedHint.trim()
        const groupMatchesQuery = queryTerm.length > 0 && (
          String(group.name ?? '').toLowerCase().includes(queryTerm)
          || String(group.id ?? '').toLowerCase().includes(queryTerm)
          || hintText.toLowerCase().includes(queryTerm)
        )
        const items = group.items.filter(item => {
          if (expandedRows[item.name] === true) return true
          const val = valueOf(item.name)
          const isOverridden = val.trim() !== factoryText(item.name)
          if (filter === 'overridden' && !isOverridden) return false
          if (filter === 'factory' && isOverridden) return false
          if (filter === 'dirty' && !isItemDirtyOf(item)) return false
          if (queryTerm.length > 0 && !groupMatchesQuery
            && !item.name.toLowerCase().includes(queryTerm)
            && !val.toLowerCase().includes(queryTerm)) {
            return false
          }
          return true
        })
        return { ...group, items, isHintDirty, groupMatchesQuery }
      }).filter(group => group.items.length > 0
        || (filter === 'dirty' && group.isHintDirty && (queryTerm.length === 0 || group.groupMatchesQuery)))

      const visibleDeferredItems = visibleGroups.flatMap(group => group.items)
      const anySummaryExpanded = visibleDeferredItems.some(item => expandedRows[item.name] === true)
      const toggleExpandAllSummaries = () => {
        const nextVal = !anySummaryExpanded
        setExpandedRows(previous => {
          const next = { ...previous }
          for (const item of visibleDeferredItems) next[item.name] = nextVal
          return next
        })
      }

      const pendingDraftCount = deferred.filter(item => !drafts[item.name] && !overrides[item.name]).length
      const batchDraftCount = pendingDraftCount > 0 ? pendingDraftCount : deferred.length

      return h('div', { className: 'dsh-tg-pane', style: { display: 'flex' } },
        warningBanner,
        h('div', { className: 'dsh-tg-toolbar' },
          renderSearchBox({
            value: query,
            onChange: setQuery,
            placeholder: '搜索工具、簇名或摘要…',
            ariaLabel: '搜索按需目录工具',
          }),
          h('select', {
            className: 'dsh-tg-select',
            'aria-label': '按目录状态筛选',
            value: filter,
            onChange: event => {
              setFilter(event.target.value)
              setExpandedRows({})
            },
          },
            h('option', { value: 'all' }, `全部按需（${deferred.length}）`),
            h('option', { value: 'overridden' }, `已覆盖（${overriddenCount}）`),
            h('option', { value: 'factory' }, `出厂默认（${deferred.length - overriddenCount}）`),
            h('option', { value: 'dirty' }, `未保存改动（${dirtyItemCount}）`),
          ),
          h('button', {
            type: 'button',
            className: btnClass(),
            disabled: busy || drafting || routing || effectivePlan.enabled !== true,
            title: effectivePlan.enabled === true ? `用 ${effectivePlan.provider} / ${effectivePlan.model} 批量起草（含簇导语）` : (effectivePlan.reason ?? '起草不可用'),
            onClick: () => void draftAll(),
          }, drafting
            ? `起草中（${progress?.current ?? 1}/${progress?.total ?? 1} 批）…`
            : effectivePlan.enabled === true ? `批量 AI 起草（${batchDraftCount}）` : '起草不可用'),
          h('button', {
            type: 'button',
            className: btnClass(),
            disabled: busy || drafting,
            onClick: () => {
              updateDrafts({})
              updateResets(Object.fromEntries(deferred.map(item => [item.name, true])))
              updateClusterDrafts({})
              updateClusterResets(Object.fromEntries(deferredClusterIds.map(id => [id, true])))
              setMessage({ tone: 'warn', text: '已在草稿中恢复出厂摘要与默认簇导语，点击「保存目录」后落盘。' })
            },
          }, '恢复出厂'),
        ),
        h('div', { className: 'dsh-tg-config-strip' },
          h('div', { className: 'dsh-tg-field-atom' },
            h('span', null, '摘要挡位'),
            h('div', { className: 'dsh-tg-seg', role: 'group', 'aria-label': '摘要挡位' },
              tierPlan.tiers.map(spec => h('button', {
                key: spec.id,
                type: 'button',
                className: 'dsh-tg-seg-btn',
                'aria-pressed': tierPlan.active === spec.id,
                disabled: busy || drafting || routing,
                title: `${spec.max} 字以内 · ${spec.batch} 条/批 · maxTokens ${spec.maxTokens}`,
                onClick: () => void chooseTier(spec.id),
              }, spec.label))),
            h('span', { style: styles.dim }, `${tierPlan.spec.max} 字以内 · ${tierPlan.spec.batch} 条/批`),
          ),
          renderDraftModelSelect({
            plan: effectivePlan,
            routing,
            disabled: busy || drafting,
            ariaLabel: '起草摘要使用的模型',
            onChange: event => void chooseRoute(event),
          }),
          h('div', { className: 'dsh-tg-field-atom' },
            h('button', {
              type: 'button',
              className: 'dsh-tg-linkbtn',
              'aria-expanded': previewOpen,
              onClick: () => setPreviewOpen(previous => !previous),
            }, previewOpen ? '收起预览' : `目录预览（${catalog?.chars ?? 0} 字）`),
            visibleDeferredItems.length > 0
              ? h(React.Fragment, null,
                  h('span', { className: 'dsh-tg-vsep', 'aria-hidden': true }),
                  h('button', {
                    type: 'button',
                    className: 'dsh-tg-linkbtn',
                    onClick: toggleExpandAllSummaries,
                  }, anySummaryExpanded ? '全部收起' : '全部展开'),
                )
              : null,
          ),
        ),
        effectivePlan.enabled !== true
          ? h('p', { style: styles.hint }, `模型起草当前不可用：${effectivePlan.reason ?? '未知原因'}。手写摘要不受影响。`)
          : null,
        routeGroups.length === 0
          ? h('p', { style: styles.hint }, effectivePlan.enabled === true
            ? '未发现可选的模型目录，当前沿用已配置的路线；模型选择不可用。'
            : '未发现可选的模型目录。')
          : null,
        message !== undefined ? h(MessageBar, { message, onClose: () => setMessage(undefined) }) : null,
        previewOpen
          ? h('div', { style: styles.card },
              h('div', { style: { ...styles.row, justifyContent: 'space-between' } },
                h('span', { style: { fontWeight: 600, fontSize: '12px' } }, `目录预览（新会话中模型收到的文本，${catalog?.chars ?? 0} 字符）`),
                h('div', { className: 'dsh-tg-seg', role: 'group', 'aria-label': '目录预览显示方式' },
                  h('button', {
                    type: 'button',
                    className: 'dsh-tg-seg-btn',
                    'aria-pressed': previewMode === 'raw',
                    onClick: () => setPreviewMode('raw'),
                  }, '原文'),
                  h('button', {
                    type: 'button',
                    className: 'dsh-tg-seg-btn',
                    'aria-pressed': previewMode === 'markdown',
                    onClick: () => setPreviewMode('markdown'),
                  }, 'Markdown'),
                ),
              ),
              h(CatalogPreview, { text: catalog?.text, mode: previewMode }),
            )
          : null,
        h('div', { className: 'dsh-tg-sum-row dsh-tg-tool-head' },
          h('span', { className: 'dsh-tg-col-head' }, '工具'),
          h('span', { className: 'dsh-tg-col-head' }, '目录摘要（点击行展开编辑）'),
          h('span', { className: 'dsh-tg-num dsh-tg-col-head' }, '字数 / 来源'),
          h('span', { className: 'dsh-tg-col-head', style: { justifySelf: 'end' } }, '操作'),
        ),
        h('div', { className: 'dsh-tg-cluster-list' },
          visibleGroups.length === 0
            ? h('p', { style: styles.hint }, queryTerm.length > 0
                ? '没有匹配当前搜索词的按需目录条目。'
                : '当前筛选下没有按需目录条目。')
            : visibleGroups.map(group => {
                // Same rule as the other two views: while searching every match
                // starts expanded and a click persists into the idle state.
                const searching = queryTerm.length > 0
                const isCollapsed = searching
                  ? (collapsedClustersInSearch[group.id] ?? false)
                  : collapsedClusters[group.id] === true
                const hintValue = group.id === 'other' ? '' : hintValueOf(group.id)
                const hintChanged = group.id !== 'other' && hintValue.trim() !== group.defaultHint.trim()
                return h('div', { key: group.id, className: 'dsh-tg-cluster', 'data-summary-cluster': group.id },
                  h('div', { className: 'dsh-tg-cluster-head' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-tg-cluster-toggle',
                      'aria-expanded': !isCollapsed,
                      onClick: () => {
                        if (searching) {
                          setCollapsedClustersInSearch(previous => ({ ...previous, [group.id]: !isCollapsed }))
                          setCollapsedClusters(previous => ({ ...previous, [group.id]: !isCollapsed }))
                        } else {
                          setCollapsedClusters(previous => ({ ...previous, [group.id]: !isCollapsed }))
                        }
                      },
                    },
                      h('span', { 'aria-hidden': true }, isCollapsed ? '▸' : '▾'),
                      h('span', null, group.name),
                      group.id !== 'other'
                        ? h('span', { style: { fontFamily: 'monospace', fontSize: '11px', opacity: 0.7 } }, group.id)
                        : null,
                      h('span', { style: styles.dim }, `${group.items.length} 项`),
                    ),
                    group.id !== 'other'
                      ? h('span', { style: styles.badge(hintChanged ? TOKEN.warn : TOKEN.muted) },
                          hintValue.trim().length > 0 ? (hintChanged ? '导语已改' : '内置导语') : '无导语')
                      : null,
                  ),
                  isCollapsed
                    ? null
                    : h(React.Fragment, null,
                        group.id !== 'other'
                          ? h('div', { className: 'dsh-tg-cluster-hint-inline' },
                              h('span', { style: styles.dim }, '簇导语'),
                              h('input', {
                                type: 'text',
                                className: 'dsh-tg-input',
                                value: hintValue,
                                placeholder: group.defaultHint || '填写适用场景，如：需要调用该 MCP 扩展能力时加载',
                                'aria-label': `${group.name} 的簇级导语`,
                                onChange: event => {
                                  const nextValue = truncateCodePoints(event.target.value, 80)
                                  updateClusterResets(previous => {
                                    if (!Object.prototype.hasOwnProperty.call(previous, group.id)) return previous
                                    const next = { ...previous }
                                    delete next[group.id]
                                    return next
                                  })
                                  updateClusterDrafts(previous => ({ ...previous, [group.id]: nextValue }))
                                },
                              }),
                              h('span', { className: 'dsh-tg-num' },
                                `${codePointLength(hintValue)}/80 · ${hintChanged ? '已改' : (group.builtin ? '内置' : '未填')}`),
                              h('button', {
                                type: 'button',
                                className: btnClass(),
                                style: { padding: '2px 7px', fontSize: '11px' },
                                'aria-label': `重起草 ${group.name} 的簇级导语`,
                                disabled: busy || drafting || routing || effectivePlan.enabled !== true,
                                title: effectivePlan.enabled === true
                                  ? `用 ${effectivePlan.provider} / ${effectivePlan.model} 重起草该簇导语（不改动工具摘要）`
                                  : (effectivePlan.reason ?? '起草不可用'),
                                onClick: () => void redraftClusterHint(group),
                              }, '重起草'),
                              h('button', {
                                type: 'button',
                                className: btnClass(),
                                style: { padding: '2px 7px', fontSize: '11px' },
                                disabled: busy || drafting || !hintChanged,
                                onClick: () => {
                                  updateClusterDrafts(previous => {
                                    const next = { ...previous }
                                    delete next[group.id]
                                    return next
                                  })
                                  updateClusterResets(previous => ({ ...previous, [group.id]: true }))
                                },
                              }, '恢复默认'),
                            )
                          : null,
                        group.items.map(item => {
                          const val = valueOf(item.name)
                          const isMod = val.trim() !== factoryText(item.name)
                          const expanded = expandedRows[item.name] === true
                          return h('div', { key: item.name, 'data-summary-row': item.name },
                            h('div', {
                              className: `dsh-tg-sum-row${expanded ? ' is-expanded' : ''}`,
                              // Same keyboard contract as the slim row.
                              role: 'button',
                              tabIndex: 0,
                              'aria-expanded': expanded,
                              onClick: () => {
                                if (!hasActiveTextSelection()) setExpandedRows(previous => ({ ...previous, [item.name]: !expanded }))
                              },
                              onKeyDown: event => {
                                if (event.key !== 'Enter' && event.key !== ' ') return
                                event.preventDefault()
                                if (!hasActiveTextSelection()) setExpandedRows(previous => ({ ...previous, [item.name]: !expanded }))
                              },
                            },
                              h('span', { className: 'dsh-tg-tool-name', title: item.name }, item.name),
                              h('span', {
                                className: `dsh-tg-preview-line${val.trim().length === 0 ? ' is-empty' : ''}`,
                                title: val,
                              }, val.trim().length > 0 ? val : '暂无摘要，点击展开编辑…'),
                              h('span', { className: 'dsh-tg-num' },
                                `${codePointLength(val)}/120 · ${isMod ? '已改' : '出厂'}`),
                              h('div', {
                                className: 'dsh-tg-row-actions',
                                onClick: event => event.stopPropagation(),
                              },
                                h('button', {
                                  type: 'button',
                                  className: btnClass(),
                                  style: { padding: '2px 7px', fontSize: '11px' },
                                  disabled: busy || drafting || routing || effectivePlan.enabled !== true,
                                  title: effectivePlan.enabled === true
                                    ? `用 ${effectivePlan.provider} / ${effectivePlan.model} 重起草这一条`
                                    : (effectivePlan.reason ?? '起草不可用'),
                                  onClick: () => {
                                    setExpandedRows(previous => ({ ...previous, [item.name]: true }))
                                    void redraftOne(item.name)
                                  },
                                }, '重起草'),
                                h('button', {
                                  type: 'button',
                                  className: btnClass(),
                                  style: { padding: '2px 7px', fontSize: '11px' },
                                  'aria-label': `${expanded ? '收起' : '编辑'} ${item.name} 目录摘要`,
                                  'aria-expanded': expanded,
                                  onClick: () => setExpandedRows(previous => ({ ...previous, [item.name]: !expanded })),
                                }, expanded ? '收起' : '编辑'),
                              ),
                            ),
                            expanded
                              ? h('div', { className: 'dsh-tg-inline-editor' },
                                  h('textarea', {
                                    className: 'dsh-tg-textarea',
                                    rows: 2,
                                    value: val,
                                    'aria-label': `${item.name} 的目录摘要`,
                                    onChange: event => updateDrafts(previous => ({
                                      ...previous,
                                      // `maxLength` counts UTF-16 units; the documented cap is code points.
                                      [item.name]: truncateCodePoints(event.target.value, 120),
                                    })),
                                  }),
                                  h('div', { style: styles.spread },
                                    h('span', { style: styles.dim }, `出厂摘要：${factoryText(item.name) || '（无）'}`),
                                    h('span', { className: 'dsh-tg-num' }, `${codePointLength(val)} / 120 码点`),
                                  ),
                                )
                              : null,
                          )
                        }),
                      ),
                )
              }),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register({
            name: 'settings.section',
            id: SECTION_ID,
            order: 60,
            label: () => '工具治理',
          }, Panel),
        )
      },
      // Pure editor logic, exposed for the vm-based client tests.
      __test: {
        summarySavePlan,
        summaryDirty,
        clusterHintSavePlan,
        clusterHintDirty,
        codePointLength,
        truncateCodePoints,
        draftRouteLabel,
        summaryTierPlan,
        SummaryStudio,
        draftMetrics,
        presetStats,
        presetOnlyBlocked,
        renderMarkdown,
        CatalogPreview,
        deferredRowsOf,
        effectiveState,
        paneStyle,
        presetLabel,
        Chips,
        recommendedPolicy,
        initializePayload,
        RECOMMENDED_MODES,
        RECOMMENDED_DEFERRED_CHARS,
        RECOMMENDED_MIN_VISIBLE_SESSIONS,
        RECOMMENDED_RESIDENT_MIN_RATE,
        SPARSE_MODEL_RESIDENT_SOFT_CAP,
        slimDirtyNames,
        FILTER_LABELS,
        SLIM_FILTER_LABELS,
        tablistKeyHandler,
        TOP_TAB_IDS,
        SUB_TAB_IDS,
        MessageBar,
        MODE_LABELS,
        TOP_MODE_LABELS,
        STRATEGY_LABELS,
        presetCanIsolate,
        defaultGovStrategy,
        formatSavedAt,
      },
    }
  },
})
