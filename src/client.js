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
    const createElement = React.createElement
    // `title` renders the browser's native tooltip while `data-tg-tip` renders
    // the panel's styled CSS tooltip. An element carrying both shows two
    // tooltips on one hover, so data-tg-tip takes ownership and the native
    // title is dropped centrally instead of at every call site.
    const h = (type, props, ...children) => {
      if (props && typeof props['data-tg-tip'] === 'string' && props['data-tg-tip'].length > 0 && props.title !== undefined) {
        const { title: _title, ...rest } = props
        return createElement(type, rest, ...children)
      }
      return createElement(type, props, ...children)
    }
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const TOOLTIP_LAYER_ID = 'dsh-tg-floating-tip'
    const TOOLTIP_VIEWPORT_MARGIN = 8
    const TOOLTIP_GAP = 8

    /**
     * Position the floating tooltip inside the viewport. `left` and `below`
     * mirror the tokens the old CSS pseudo-element read from
     * `data-tg-tip-pos`; without them the bubble sits above and right-aligns
     * to its trigger.
     *
     * @param {{left:number,right:number,top:number,bottom:number}} rect
     * @param {{width:number,height:number}} tip
     * @param {{width:number,height:number}} viewport
     * @param {string} [pos]
     * @returns {{left:number,top:number}}
     */
    function floatingTipPosition(rect, tip, viewport, pos = '') {
      const tokens = String(pos).split(/\s+/)
      const alignLeft = tokens.includes('left')
      const preferBelow = tokens.includes('below')
      const maxLeft = viewport.width - tip.width - TOOLTIP_VIEWPORT_MARGIN
      let left = alignLeft ? rect.left : rect.right - tip.width
      left = Math.max(TOOLTIP_VIEWPORT_MARGIN, Math.min(left, maxLeft))
      const above = rect.top - tip.height - TOOLTIP_GAP
      const below = rect.bottom + TOOLTIP_GAP
      let top = preferBelow ? below : above
      if (top + tip.height > viewport.height - TOOLTIP_VIEWPORT_MARGIN) top = above
      if (top < TOOLTIP_VIEWPORT_MARGIN) top = below
      top = Math.max(TOOLTIP_VIEWPORT_MARGIN, Math.min(top, viewport.height - tip.height - TOOLTIP_VIEWPORT_MARGIN))
      return { left: Math.round(left), top: Math.round(top) }
    }

    let floatingTips = undefined
    let floatingTipUsers = 0

    function createFloatingTips() {
      if (typeof document === 'undefined' || document.body === null) return undefined
      // Drop a node left behind by a module reload so the page ends up with
      // exactly one visible bubble. Listeners from the old closure are gone
      // with that closure, so they cannot drive this node.
      const stale = document.getElementById(TOOLTIP_LAYER_ID)
      if (stale !== null) stale.remove()
      const tip = document.createElement('div')
      tip.id = TOOLTIP_LAYER_ID
      tip.className = 'dsh-tg-floating-tip'
      tip.setAttribute('role', 'tooltip')
      document.body.appendChild(tip)

      let active = null
      let previousDescribedBy = null
      let tipObserver = null
      const stopObserving = () => {
        if (tipObserver === null) return
        tipObserver.disconnect()
        tipObserver = null
      }
      const restore = () => {
        if (active === null) return
        stopObserving()
        if (previousDescribedBy === null) active.removeAttribute('aria-describedby')
        else active.setAttribute('aria-describedby', previousDescribedBy)
        active = null
        previousDescribedBy = null
      }
      const hide = () => {
        restore()
        tip.style.visibility = 'hidden'
        tip.style.opacity = '0'
      }
      const place = () => {
        if (active === null) return
        // A filter or refresh can remove the trigger while its tooltip is
        // open. Without this guard the zero-sized detached rect would pin the
        // next scroll/resize placement to the viewport's top-left corner.
        if (!active.isConnected) {
          hide()
          return
        }
        const rect = active.getBoundingClientRect()
        if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
          hide()
          return
        }
        const position = floatingTipPosition(
          rect,
          { width: tip.offsetWidth, height: tip.offsetHeight },
          { width: window.innerWidth, height: window.innerHeight },
          active.getAttribute('data-tg-tip-pos') ?? '',
        )
        tip.style.left = `${position.left}px`
        tip.style.top = `${position.top}px`
      }
      const show = trigger => {
        if (trigger === active) {
          place()
          return
        }
        restore()
        const text = trigger.getAttribute('data-tg-tip')
        if (typeof text !== 'string' || text.length === 0) return
        active = trigger
        previousDescribedBy = trigger.getAttribute('aria-describedby')
        const ids = (previousDescribedBy ?? '').split(/\s+/).filter(Boolean)
        if (!ids.includes(tip.id)) trigger.setAttribute('aria-describedby', [...ids, tip.id].join(' '))
        tip.textContent = text
        tip.style.visibility = 'visible'
        tip.style.opacity = '1'
        if (typeof MutationObserver === 'function') {
          tipObserver = new MutationObserver(() => {
            if (active === null) return
            const nextText = active.getAttribute('data-tg-tip')
            if (typeof nextText !== 'string' || nextText.length === 0) {
              hide()
              return
            }
            tip.textContent = nextText
            place()
          })
          tipObserver.observe(trigger, { attributes: true, attributeFilter: ['data-tg-tip'] })
        }
        place()
      }
      const triggerOf = target => {
        const element = target !== null && typeof target === 'object' && typeof target.closest === 'function'
          ? target
          : (target?.parentElement ?? null)
        const trigger = element?.closest?.('[data-tg-tip]')
        return trigger && trigger.closest('[data-tg-scope]') !== null ? trigger : null
      }
      const onPointerOver = event => {
        if (active !== null && !active.isConnected) hide()
        const trigger = triggerOf(event.target)
        if (trigger !== null) show(trigger)
      }
      const onPointerOut = event => {
        if (active === null) return
        const next = event.relatedTarget ?? null
        if (next !== null && typeof next.nodeType === 'number' && active.contains(next)) return
        hide()
      }
      const onFocusIn = event => {
        const trigger = triggerOf(event.target)
        if (trigger === null) return
        let visible = true
        try {
          visible = typeof trigger.matches !== 'function' || trigger.matches(':focus-visible')
        } catch {
          visible = true
        }
        if (visible) show(trigger)
      }
      const onFocusOut = event => {
        if (active !== null && event.target === active) hide()
      }
      const onViewportChange = () => {
        if (active !== null) place()
      }
      document.addEventListener('pointerover', onPointerOver, true)
      document.addEventListener('pointerout', onPointerOut, true)
      document.addEventListener('focusin', onFocusIn, true)
      document.addEventListener('focusout', onFocusOut, true)
      window.addEventListener('scroll', onViewportChange, true)
      window.addEventListener('resize', onViewportChange)
      return {
        cleanup() {
          hide()
          document.removeEventListener('pointerover', onPointerOver, true)
          document.removeEventListener('pointerout', onPointerOut, true)
          document.removeEventListener('focusin', onFocusIn, true)
          document.removeEventListener('focusout', onFocusOut, true)
          window.removeEventListener('scroll', onViewportChange, true)
          window.removeEventListener('resize', onViewportChange)
          tip.remove()
        },
      }
    }

    function installFloatingTips() {
      if (floatingTips === undefined) {
        floatingTips = createFloatingTips()
        if (floatingTips === undefined) return undefined
      }
      floatingTipUsers += 1
      let disposed = false
      return {
        dispose() {
          if (disposed) return
          disposed = true
          floatingTipUsers = Math.max(0, floatingTipUsers - 1)
          if (floatingTipUsers > 0) return
          floatingTips?.cleanup()
          floatingTips = undefined
        },
      }
    }

    function useFloatingTips() {
      useEffect(() => {
        const layer = installFloatingTips()
        return () => layer?.dispose()
      }, [])
    }

    const API = '/api/plugins/tool-governance'
    const SECTION_ID = 'tool-governance'
    /** Dictionary namespace owned by this plugin. */
    const LOCALE_NS = 'plugin.toolGovernance'

    /**
     * Translation function for the panel.
     *
     * The Chinese source text is the key: an entry missing from a dictionary
     * renders the text authored in this file, so a host without the locale
     * plugin needs no branch here and a missing English entry degrades to
     * Chinese rather than to a raw identifier. `apply` rebinds this to the
     * host's namespace-bound translator once the service is available.
     */
    const fallbackT = (key, params) => (params === undefined
      ? key
      : key.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)))
    let t = fallbackT
    let activeLocaleService = undefined
    let localeRevision = 0
    const localeListeners = new Set()
    const notifyLocaleChange = () => {
      localeRevision += 1
      for (const listener of [...localeListeners]) {
        try { listener(localeRevision) } catch {}
      }
    }

    /**
     * English dictionary for {@link LOCALE_NS}.
     *
     * Only English is stored: the key IS the Chinese source text, so the
     * Chinese dictionary is the identity map built from these keys (see
     * DICTIONARY_ZH). Every key here corresponds to one t("…") call site, and a
     * key that is absent renders its Chinese source, never a raw identifier.
     */
    const DICTIONARY_EN = {
      "紧凑": "Compact",
      "标准": "Standard",
      "详细": "Detailed",
      "跟随 Profile 默认模型": "Follow the profile default model",
      "跟随插件配置": "Follow the plugin configuration",
      "面板保存的模型": "Model saved on this panel",
      "跟随 DSH 辅助模型": "Follow the DSH auxiliary model",
      "暂无可用的起草模型": "No drafting model available",
      "直通": "Passthrough",
      "按需披露": "On-demand disclosure",
      "仅自带工具": "Preset tools only",
      "治理": "Governance",
      "按需披露（常用常驻，其余按需展开）": "On-demand disclosure (frequent tools stay resident, the rest load on demand)",
      "仅自带工具（禁用其余扩展工具）": "Preset tools only (all other extension tools are blocked)",
      "含分叉子代理": "Forked subagents included",
      "含全部子代理": "All subagents included",
      "主会话与分叉子代理共用策略以保缓存；独立子代理不受限。": "The main session and forked subagents share one policy to preserve the prompt cache; standalone subagents are unrestricted.",
      "主会话与所有子代理共用本页策略，独立子代理也会按需披露并受彻底屏蔽限制。": "The main session and every subagent share this page's policy; standalone subagents also follow on-demand disclosure and blocking.",
      "标准模式": "Standard",
      "聊天模式": "Chat",
      "PTC 模式": "PTC",
      "极简模式": "Minimal",
      "创造模式": "Create",
      "已直通：全量加载所有工具，不做任何裁剪。": "Passthrough: every tool loads in full, nothing is cropped.",
      "按需披露：完整常驻 / 精简常驻 / 按需披露 / 彻底屏蔽四态；按需工具只增不减，作用范围由子代理选项决定。": "On-demand disclosure with four states — full resident, slim resident, on demand and blocked; tools unlocked on demand only accumulate, and the subagent scope decides who shares this policy.",
      "仅保留预设自带工具与白名单，其余扩展工具对主会话与子代理一律禁用。": "Only the preset's own tools and the allow list stay; every other extension tool is blocked for the main session and subagents.",
      "常驻": "Resident",
      "精简": "Slim",
      "按需": "On demand",
      "禁用": "Blocked",
      "全部": "All",
      "已配置": "Configured",
      "待补齐": "Awaiting copy",
      "可精简": "Slimmable",
      "已有文案": "Has copy",
      "已陈旧": "Stale",
      // `{p0}` is the 万 count, `{p1}` the same value in thousands: zh reads
      // "1.8 万", en reads "18.0k". Both numbers are pre-scaled by the caller.
      "{p0} 万": "{p1}k",
      "（当前没有可预览的目录文本）": "(no catalog text to preview)",
      "无样本": "N/A",
      "关闭提示": "Dismiss message",
      "起草模型": "Drafting model",
      "选择即生效（精简描述与按需目录共用）": "Applies immediately (shared by slim descriptions and the on-demand catalog)",
      "跟随插件配置（{p0} / {p1}）": "Follow the plugin configuration ({p0} / {p1})",
      "跟随 Profile 默认（{p0} / {p1}）": "Follow the profile default ({p0} / {p1})",
      "跟随 DSH 辅助模型（{p0} / {p1}）": "Follow the DSH auxiliary model ({p0} / {p1})",
      "保存中…": "Saving…",
      "清除搜索": "Clear search",
      "暂无": "None",
      "移除 {p0}": "Remove {p0}",
      "刷新状态失败：{p0}": "Refreshing the state failed: {p0}",
      "已保存，活动会话将在下一步生效。": "Saved. Active sessions apply it on their next step.",
      "保存失败：{p0}": "Saving failed: {p0}",
      "已放弃当前预设的未保存策略改动与精简草稿。": "Discarded this preset's unsaved policy changes and slim drafts.",
      "环境已重新扫描。": "The environment has been rescanned.",
      "重扫失败：{p0}": "Rescanning failed: {p0}",
      "当前没有可用的预设视图，未删除任何配置。": "No preset view is available, so nothing was deleted.",
      "已清理 {p0} 条失效配置。": "Removed {p0} stale entries.",
      "清理失败：{p0}": "Cleanup failed: {p0}",
      "工具「{p0}」已在保留名单中。": "Tool \"{p0}\" is already on the allow list.",
      "前缀「{p0}」已在保留名单中。": "Prefix \"{p0}\" is already on the allow list.",
      "环境扫描失败：{p0}": "Environment scan failed: {p0}",
      "已跳过初始化：未写入配置，所有预设保持直通零干预。": "Setup skipped: nothing was written, and every preset stays passthrough with zero intervention.",
      "（原配置已自动备份，可随时回退）": "(the previous configuration was backed up automatically and can be restored at any time)",
      "初始化已生效{p0}，已跳转至「按需目录」；摘要保存对新会话生效。": "Setup is in effect{p0} and the on-demand catalog is open; saved summaries apply to new sessions.",
      "初始化已生效{p0}，活动会话将于下一步应用新策略。": "Setup is in effect{p0}; active sessions apply the new policy on their next step.",
      "初始化已写入{p0}，但状态刷新失败；请点击「重试」读取最新状态。": "Setup was written{p0}, but refreshing the state failed; click Retry to read the latest state.",
      "初始化失败：{p0}": "Setup failed: {p0}",
      "正在读取工具治理状态…": "Reading tool governance state…",
      "工具治理": "Tool Governance",
      "无法读取状态：{p0}": "Cannot read the state: {p0}",
      "重试": "Retry",
      "关闭": "Close",
      "未知": "Unknown",
      "已将「{p0}」的草稿改为「{p1}」；返回「策略」保存后生效。": "\"{p0}\" is now drafted as \"{p1}\"; go back to Policy and save to apply it.",
      "（预计 {p0}{p1}% / {p2}）": "(estimated {p0}{p1}% / {p2})",
      "当前草稿指标": "Current draft metrics",
      "~{p0} tok": "~{p0} tok",
      "（{p0} 字）": " ({p0} chars)",
      "{p0}字": "{p0} chars",
      "· 节省": " · saved",
      "· 含目录": " · incl. catalog",
      "目录开销按已保存策略计，保存后更新": "Catalog cost uses the saved policy and updates after you save",
      "已扣除按需目录的估算 tokens": "Already subtracts the on-demand catalog's estimated tokens",
      "待保存": "Pending save",
      "（待保存）": " (pending save)",
      "按需目录文本的估算 tokens": "Estimated tokens of the on-demand catalog text",
      "{p0} / {p1} 项": "{p0} / {p1} tools",
      "（含精简 {p0}）": "(including {p0} slim)",
      "· 精简省 {p0}": " · slim saves {p0}",
      "· 精简省 ~{p0} tok": " · slim saves ~{p0} tok",
      "· 精简省 {p0}字": " · slim saves {p0} chars",
      "· 按需": " · on demand",
      "· 禁用": " · blocked",
      "· 内置": " · built-in",
      "治理方式": "Strategy",
      "该预设无法枚举预设自带工具，此选择会降级为不裁剪": "This preset cannot enumerate its own tools, so this choice degrades to no cropping",
      "改为按需披露": "Switch to on-demand disclosure",
      "PTC 预设不支持仅自带工具隔离": "PTC presets cannot isolate preset tools",
      "子代理范围": "Subagent scope",
      "搜索工具、簇名或文案…": "Search tools, clusters or copy…",
      "搜索工具": "Search tools",
      "按状态筛选": "Filter by state",
      "套用推荐": "Apply recommendation",
      "把普通工具全部设为常驻；上游自管的屏蔽与失效配置保持原样": "Set every ordinary tool to resident; upstream blocking and stale entries stay as they are",
      "全设为常驻": "Make all resident",
      "已把普通工具全部设为常驻，并保留 {p0} 项受保护设置。": "Every ordinary tool is now resident; {p0} protected settings were kept.",
      "已把普通工具全部设为常驻。": "Every ordinary tool is now resident.",
      "{p0}（{p1}）": "{p0} ({p1})",
      "（{p0}）": " ({p0})",
      "清理失效（{p0}）": "Clean up stale ({p0})",
      "从配置中移除已卸载插件残留的失效条目：{p0}": "Remove stale entries left over from uninstalled plugins: {p0}",
      "工具名；右侧标签标注豁免 / 自管": "Tool name; the badges to the right mark exempt / preset-managed tools",
      "工具": "Tool",
      "Tokens": "Tokens",
      "工具定义估算 tokens（英文 0.3 / 中文 0.6 tok/字）：常驻时计入首轮上下文，数值越大越占预算": "Estimated tool definition tokens (0.3 ASCII / 0.6 non-ASCII tok/char): charged to the first turn while resident, so larger numbers cost more budget",
      "估算 tokens": "Est. tokens",
      "工具定义字符数：常驻时计入首轮上下文，数值越大越占预算": "Tool definition size: charged to the first turn while resident, so larger numbers cost more budget",
      "字符": "Chars",
      "使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见或调用过该工具的会话数；悬停行内数字可看具体样本": "Usage rate = sampled sessions that called this tool ÷ sampled sessions where it was visible or called; hover a number to see the sample",
      "使用率": "Usage",
      "豁免：agent 自有层，不受本插件治理；自管：上游自管，由宿主按技能/状态放行": "Exempt: registered on the agent's own layer, outside this plugin's governance. Managed: upstream-managed, released by the host per skill or state",
      "状态": "State",
      "常驻：首轮即提供；按需：进目录，按需解锁；禁用：不下发且拒绝解锁": "Resident: offered from the first turn. On demand: listed in the catalog and unlocked when needed. Blocked: never sent and never unlockable",
      "加载方式": "Loading",
      "没有匹配「{p0}」的工具。": "No tool matches \"{p0}\".",
      "当前筛选「{p0}」下没有工具。": "No tool matches the \"{p0}\" filter.",
      "清除筛选": "Clear filters",
      "{p0} 个": "{p0}",
      "{p0} 工具簇策略": "{p0} cluster strategy",
      "内置自管，由宿主按技能/状态放行": "Upstream-managed; the host releases it per skill or state",
      "不可配置": "Not configurable",
      "预设自管，实际常驻": "Preset-managed, effectively resident",
      "豁免：注册在 agent 自有层，不受本插件治理": "Exempt: registered on the agent's own layer, outside this plugin's governance",
      "预设自管": "Preset-managed",
      "豁免": "Exempt",
      "同类加载器由插件保护常驻，避免折叠后自锁死": "Another loader of the same kind keeps this resident, so folding it cannot lock the loader out",
      "保护": "Protected",
      "自管：上游自管，由宿主按技能/状态放行，不受本插件按需折叠治理": "Managed: upstream-managed and released by the host per skill or state, so this plugin cannot fold it",
      "自管": "Managed",
      "点击前往「精简描述」为该工具填写或 AI 起草文案": "Open Slim descriptions to write or AI-draft copy for this tool",
      "待补文案 →": "Needs copy →",
      "失效工具不可精简": "Stale tools cannot be slimmed",
      "该工具的描述由运行期动态生成，无法安全精简，暂不支持精简常驻": "This tool builds its description at runtime, so it cannot be slimmed safely and does not support slim residency yet",
      "该工具不可精简": "This tool cannot be slimmed",
      "原文已变更（哈希失配）：可先选中，保存前需在「精简描述」重新保存": "The source text changed (hash mismatch): you may select it now, but save it again under Slim descriptions before committing",
      "暂无精简文案：可先选中，保存前统一在「精简描述」手动输入或 AI 起草": "No slim copy yet: you may select it now, but write or AI-draft one under Slim descriptions before committing",
      "自有层，实际常驻": "Own-layer tool, effectively resident",
      "防死锁保护，实际常驻": "Protected against deadlock, effectively resident",
      "已保存配置对该工具不生效，当前会话实际常驻": "The saved configuration does not apply to this tool; the current session keeps it resident",
      "上游原描述已变更，已回退原版": "The upstream description changed, so the original is back in force",
      "精简已陈旧": "Slim copy is stale",
      "顶层描述约 {p0} tok（{p1} 字，≥ {p2}），可前往「精简描述」优化": "Top-level description is ~{p0} tok ({p1} chars, ≥ {p2}); consider trimming it under Slim descriptions",
      "顶层描述 {p0} 字（≥ {p1}），可前往「精简描述」优化": "Top-level description is {p0} chars (≥ {p1}); consider trimming it under Slim descriptions",
      "精简后约 {p0} tok（原约 {p1} tok，{p2}；字符数 {p3} / 原 {p4}）": "After slimming: ~{p0} tok (was ~{p1} tok, {p2}; {p3} / {p4} chars)",
      "工具定义约 {p0} tok（{p1} 字符；常驻时计入首轮上下文，按英文 0.3 / 中文 0.6 tok/字估算）": "Tool definition ~{p0} tok ({p1} chars; charged to the first turn while resident, estimated at 0.3 ASCII / 0.6 non-ASCII tok/char)",
      "工具定义估算 {p0} tokens": "Tool definition ~{p0} tokens",
      "省约 {p0} tok": "saves ~{p0} tok",
      "增约 {p0} tok": "adds ~{p0} tok",
      "精简后字符数：{p0}（原文 {p1}，省 {p2}）": "After slimming: {p0} chars (was {p1}, saving {p2})",
      "工具定义字符数：{p0}（本工具定义原文的长度，常驻时计入首轮上下文）": "Tool definition size: {p0} (the length of this definition; charged to the first turn while resident)",
      "工具定义字符数 {p0}": "Tool definition size {p0}",
      "使用率：采样窗口内该工具未出现过，暂无可比数据": "Usage: this tool never appeared in the sampling window, so there is nothing to compare",
      "使用率：{p0}（{p1} 个会话调用过 / {p2} 个会话可见或调用过）": "Usage: {p0} ({p1} sessions called / {p2} sessions visible or called)",
      "使用率 {p0}": "Usage {p0}",
      "保留项": "Kept",
      "{p0} 策略（{p1}，不可修改）": "{p0} strategy ({p1}, read-only)",
      "内置": "Built-in",
      "{p0} 策略（内置自管）": "{p0} strategy (built-in, host-managed)",
      "{p0} 策略": "{p0} strategy",
      "目录仅列工具名与简介，会话内固定不变以保缓存；「内置自管」工具由宿主按需放行，不写入目录。": "The catalog lists names and one-line summaries only; it stays fixed within a session to preserve the prompt cache. Built-in host-managed tools are released by the host on demand and never appear there.",
      "其他工具": "Other tools",
      "单条上限须为 {p0}–{p1} 之间的整数": "The per-entry limit must be an integer between {p0} and {p1}",
      "精简描述单条上限已更新为 {p0} 字符": "The per-entry slim description limit is now {p0} characters",
      "更新上限失败：{p0}": "Updating the limit failed: {p0}",
      "{p0} 长度为 {p1} 字符，超过上限 {p2}": "{p0} is {p1} characters, over the {p2} limit",
      "没有可保存的非空精简描述": "There is no non-empty slim description to save",
      "以下待精简工具尚未填写文案：{p0}": "These tools still need slim copy: {p0}",
      "已保存 {p0} 条精简文案，但策略保存失败：{p1}": "Saved {p0} slim descriptions, but saving the policy failed: {p1}",
      "已批量保存 {p0} 条精简文案并生效策略，活动会话将在下一步生效。": "Saved {p0} slim descriptions and committed the policy; active sessions apply it on their next step.",
      "已保存「{p0}」精简描述，可在工具列表保存「精简」策略": "Saved the slim description for \"{p0}\"; save the Slim strategy in the tool list to apply it",
      "已批量保存 {p0} 条精简描述": "Saved {p0} slim descriptions",
      "保存精简描述失败：{p0}": "Saving the slim description failed: {p0}",
      "精简描述不能为空；如需删除请点击「清空」": "A slim description cannot be empty; click Clear to delete it",
      "已清空「{p0}」精简描述": "Cleared the slim description for \"{p0}\"",
      "清空精简描述失败：{p0}": "Clearing the slim description failed: {p0}",
      "起草中 0/{p0}…": "Drafting 0/{p0}…",
      "起草中 {p0}/{p1}…": "Drafting {p0}/{p1}…",
      "已为 {p0} 个工具生成候选精简文案，核对后点击「保存全部文案」或「保存文案并生效策略」": "Drafted candidate copy for {p0} tools; review it, then click Save all copy or Save copy and apply the policy",
      "已为 {p0} 个工具生成候选精简文案（其中 {p1} 项仍超上限，已标红待微调）": "Drafted candidate copy for {p0} tools ({p1} still exceed the limit and are highlighted in red for editing)",
      "未生成候选文案": "No candidate copy was produced",
      "（前 {p0} 项已填入草稿）": "(the first {p0} entries are filled in)",
      "AI 起草精简描述失败{p0}：{p1}": "AI drafting slim descriptions failed{p0}: {p1}",
      "起草模型已重置为「{p0}」。": "The drafting model was reset to \"{p0}\".",
      "起草模型已改为 {p0} / {p1}。": "The drafting model is now {p0} / {p1}.",
      "保存起草模型失败：{p0}": "Saving the drafting model failed: {p0}",
      "搜索精简描述工具": "Search slim-description tools",
      "按精简状态筛选": "Filter by slim status",
      "待补齐（{p0}）": "Awaiting copy ({p0})",
      "{p0}（≥{p1} 字）": "{p0} (≥ {p1} chars)",
      "全部（{p0}）": "All ({p0})",
      "正在起草，请等待本批返回": "Drafting is running; wait for this batch to return",
      "正在切换起草模型，切换完成后即可起草": "The drafting model is switching; drafting becomes available once it settles",
      "当前筛选下没有需要起草的工具（已有文案的无需重写）": "No tool in this filter needs copy (ones that already have copy are left alone)",
      "为当前筛选下 {p0} 个尚无文案的工具起草精简描述": "Draft slim descriptions for the {p0} tools in this filter that have no copy yet",
      "批量 AI 起草（{p0}）": "Batch AI draft ({p0})",
      "当前筛选下没有可保存的文案（改动需与已保存内容不同）": "Nothing to save in this filter (a change must differ from what is stored)",
      "保存当前可见的 {p0} 条未保存精简文案；与起草模型是否就绪无关": "Save the {p0} unsaved slim descriptions currently visible; this does not depend on the drafting model",
      "保存全部（{p0}）": "Save all ({p0})",
      "单条上限": "Per-entry limit",
      "精简上限预设": "Slim limit presets",
      "精简描述单条上限": "Slim description limit",
      "应用上限": "Apply limit",
      "精简描述起草使用的模型": "Model used to draft slim descriptions",
      "全部收起": "Collapse all",
      "全部展开": "Expand all",
      "策略草稿中有 {p0} 个工具已选「精简」但尚缺有效文案，补齐后可一次性保存生效。": "{p0} tools in the policy draft are set to Slim but have no valid copy yet; fill them in and the whole policy can be saved at once.",
      "仅看待补齐（{p0}）": "Only awaiting copy ({p0})",
      "一次性保存所有待补精简文案并提交当前策略": "Save every pending slim description and commit the current policy in one go",
      "请先为全部待补齐工具填写或起草合法长度的精简文案": "Write or draft a valid-length slim description for every pending tool first",
      "保存文案并生效策略": "Save copy and apply the policy",
      "精简描述预览（点击行展开编辑）": "Slim description preview (click a row to edit)",
      "精简描述预览": "Slim description",
      "Tokens / 节省": "Tokens / saved",
      "估算 tokens / 节省": "Est. tokens / saved",
      "字数 / 节省": "Chars / saved",
      "操作": "Actions",
      "当前策略草稿中尚未选择「精简」工具；可在「工具列表」中将常驻长描述工具切为「精简」后在此编写或 AI 起草。": "No tool is set to Slim in the current policy draft. Switch resident tools with long descriptions to Slim under Tool list first, then write or AI-draft copy here.",
      "前往工具列表 →": "Go to Tool list →",
      "没有匹配「{p0}」的精简工具。": "No slimmable tool matches \"{p0}\".",
      "当前策略草稿中没有待补文案的「精简」工具（筛选：{p0}，{p1} 项）。": "The policy draft has no Slim tool awaiting copy (filter: {p0}, {p1} tools).",
      "已就绪": "Ready",
      "原文已变更": "Source changed",
      "待编写": "To write",
      "策略草稿待精简": "Policy draft needs slim copy",
      "暂无精简文案，点击展开编写或 AI 起草": "No slim copy yet; expand to write it or draft with AI",
      "暂无精简文案，点击展开编写或 AI 起草…": "No slim copy yet; expand to write it or draft with AI…",
      "{p0}{p1}": "{p0}{p1}",
      "原 {p0}": "was {p0}",
      "~{p0} tok{p1}": "~{p0} tok{p1}",
      "原 ~{p0} tok": "was ~{p0} tok",
      "精简后约 {p0} tok（{p1} 字）；原顶层描述约 {p2} tok（{p3} 字）": "After slimming: ~{p0} tok ({p1} chars); original top-level description: ~{p2} tok ({p3} chars)",
      "原顶层描述约 {p0} tok（{p1} 字）": "Original top-level description: ~{p0} tok ({p1} chars)",
      "字数变短但估算 tokens 反增（中文密度高于英文），建议改用更精炼的英文或进一步压缩": "Shorter in characters but higher in estimated tokens (non-ASCII is denser per char than ASCII); consider tighter English or further trimming",
      "{p0}字{p1}": "{p0} chars{p1}",
      "原 {p0}字": "was {p0} chars",
      "AI 起草": "AI draft",
      "{p0} {p1} 精简描述": "{p0} {p1} slim description",
      "收起": "Collapse",
      "编辑": "Edit",
      "原顶层描述 {p0}（{p1} 字 · 上限 {p2} 字符）": "Original top-level description: {p0} ({p1} chars · limit {p2} chars)",
      "原顶层描述约 {p0} tok（{p1} 字 · 上限 {p2} 字符）": "Original top-level description: ~{p0} tok ({p1} chars · limit {p2} chars)",
      "原顶层描述 {p0} 字（上限 {p1} 字符）": "Original top-level description: {p0} chars (limit {p1})",
      "{p0} / {p1} 字符": "{p0} / {p1} chars",
      "· {p0}（省 {p1}%）": " · {p0} (-{p1}%)",
      "· {p0}（增 {p1}%，未省 token）": " · {p0} (+{p1}%, no token saving)",
      "· 约 {p0} tok（省 {p1}%）": " · ~{p0} tok (-{p1}%)",
      "· 约 {p0} tok（增 {p1}%，未省 token）": " · ~{p0} tok (+{p1}%, no token saving)",
      "· 省 {p0} 字（{p1}%）": " · saves {p0} chars ({p1}%)",
      "{p0} 精简描述": "{p0} slim description",
      "手动输入或点击「AI 起草」生成精简描述（上限 {p0} 字符）…": "Type it, or click AI draft to generate a slim description (limit {p0} characters)…",
      "清空": "Clear",
      "保存文案": "Save copy",
      "当前展示已保存的 {p0} 项；「工具列表」改动保存后同步。": "Showing the {p0} stored entries; the tool list syncs once its changes are saved.",
      "没有可用的预设。": "No preset is available.",
      "该预设已不在当前注册表中，其策略不参与任何裁剪。": "This preset is no longer registered, so its policy crops nothing.",
      "PTC 预设不支持预设隔离，当前选择会降级为不裁剪": "PTC presets cannot isolate preset tools, so this choice degrades to no cropping",
      "切换工具治理": "Toggle tool governance",
      "点击关闭工具治理": "Click to turn tool governance off",
      "点击开启工具治理": "Click to turn tool governance on",
      "预设": "Preset",
      "选择要配置的 Agent 预设": "Choose the agent preset to configure",
      "保存或起草进行中，完成后可切换预设": "Saving or drafting is running; switch presets once it finishes",
      "{p0}{p1}{p2}": "{p0}{p1}{p2}",
      "切换到留有未保存草稿的预设": "Switch to a preset that still has an unsaved draft",
      "切换到「{p0}」处理未保存草稿": "Switch to \"{p0}\" to handle its unsaved draft",
      "另有 {p0} 个预设未保存": "{p0} other presets have unsaved changes",
      "分析对象": "Analyze",
      "选择统计分析的 Agent 预设": "Choose the agent preset to analyze",
      "全部预设对比（{p0}）": "Compare all presets ({p0})",
      "配置该预设 →": "Configure this preset →",
      "活跃预设总数": "Active presets",
      "已启用裁剪": "Cropping enabled",
      "活跃预设": "Active presets",
      "· 已启用裁剪": " · cropping enabled",
      "最高真实净节省": "Best true net saving",
      "最高含目录节省": "Best saving incl. catalog",
      "最高净节省": "Best net saving",
      "节省": "Saved",
      "净节省只按工具定义计": "Net saving counts tool definitions only",
      "净节省 / 含目录：净节省只按工具定义计，含目录再扣除按需目录开销": "Net saving / incl. catalog: net saving counts tool definitions only; incl. catalog also subtracts the on-demand catalog cost",
      "「净节省」只按工具定义计；「含目录」再扣除按需披露静态目录自身开销（英文 0.3 / 中文 0.6 tok/字，仅供参考）；直通模式预设也可点「分析」查看其潜在可折叠的大工具。": "Net saving counts tool definitions only; incl. catalog also subtracts the static on-demand catalog's own overhead (0.3 ASCII / 0.6 non-ASCII tok/char, for reference only); a passthrough preset can still be analyzed to see which large tools could be folded.",
      "统计指标": "Statistics metrics",
      "没有活跃的预设。": "No preset is active.",
      "Agent 预设": "Agent preset",
      "模式": "Mode",
      "常驻工具数": "Resident tools",
      "常驻 Tokens": "Resident tokens",
      "常驻 tokens": "Resident tokens",
      "常驻字符": "Resident chars",
      "目录开销": "Catalog cost",
      "真实净节省": "True net saving",
      "该预设的注册记录损坏，宿主不会加载它；下面的数字仅按保存的配置推算": "This preset's registration is broken and the host will not load it; the numbers below are projected from the saved configuration",
      "损坏": "Broken",
      "与其它插件存在工具定义冲突，推荐保持直通": "Tool definitions conflict with another plugin, so staying passthrough is recommended",
      "建议直通": "Passthrough suggested",
      "含未保存草稿": "Has an unsaved draft",
      "分析 {p0}": "Analyze {p0}",
      "分析": "Analyze",
      "「真实净节省」按估算 tokens 计算，已扣除按需披露静态目录自身开销（英文 0.3 / 中文 0.6 tok/字，仅供参考）；直通模式预设也可点「分析」查看其潜在可折叠的大工具。": "True net saving is calculated in estimated tokens and already subtracts the catalog's own overhead (0.3 ASCII / 0.6 non-ASCII tok/char, for reference only); a passthrough preset can still be analyzed to see which large tools could be folded.",
      "「真实净节省」已扣除按需披露静态目录自身的字符开销；直通模式预设也可点「分析」查看其潜在可折叠的大工具。": "True net saving already subtracts the catalog's own character cost; a passthrough preset can still be analyzed to see which large tools could be folded.",
      "该预设已失效，无法统计。": "This preset is no longer registered, so it cannot be analyzed.",
      "其他": "Other",
      "优化诊断建议": "Optimization suggestions",
      "该模式只保留预设自带工具与白名单，没有可调的工具状态；如需精细裁剪，可切到「治理」模式。": "This mode keeps only the preset's own tools and the allow list, so there are no per-tool states; switch to Governance for finer control.",
      "当前未检出明显的大体积低频常驻项或高频折叠项。": "No obviously oversized low-frequency resident tool or frequently folded tool was detected.",
      "定义 {p0}（{p1} 字符）· 使用率仅 {p2} · 当前常驻": "{p0} ({p1} chars) · usage only {p2} · currently resident",
      "定义约 {p0} tok（{p1} 字符）· 使用率仅 {p2} · 当前常驻": "~{p0} tok ({p1} chars) · usage only {p2} · currently resident",
      "定义 {p0} 字符 · 使用率仅 {p1} · 当前常驻": "{p0} chars of definition · usage only {p1} · currently resident",
      "切为按需": "Make on demand",
      "开启治理模式": "Enable governance",
      "使用率高达 {p0} · 当前按需（可能增加解锁轮次）": "Usage as high as {p0} · currently on demand (may cost extra unlock rounds)",
      "切为常驻": "Make resident",
      "内置自管": "Built-in, host-managed",
      "当前图表基于「策略」中的未保存草稿实时计算；返回策略页可保存或撤销。": "These charts use the unsaved policy draft; go back to Policy to save or discard it.",
      "常驻 Tokens（{p0} / {p1} 项）": "Resident tokens ({p0} / {p1} tools)",
      "常驻估算 tokens（{p0} / {p1} 项）": "Resident est. tokens ({p0} / {p1} tools)",
      "常驻定义字符（{p0} / {p1} 项）": "Resident definition chars ({p0} / {p1} tools)",
      "分母为可治理估算 tokens（常驻 + 已省 + 按需 + 禁用），不含内置自管——那部分本插件无法裁剪": "The denominator is governable estimated tokens (resident + saved + on demand + blocked) and excludes host-managed built-ins, which this plugin cannot crop",
      "分母为可治理字符（常驻 + 已省 + 按需 + 禁用），不含内置自管——那部分本插件无法裁剪": "The denominator is governable characters (resident + saved + on demand + blocked) and excludes host-managed built-ins, which this plugin cannot crop",
      "{p0} 项": "{p0} tools",
      "{p0} 项 {p1}": "{p0} tools {p1}",
      "· 目录开销": " · catalog cost",
      "· 内置自管": " · host-managed built-ins",
      "Token 预算构成（全量 {p0} = 可治理 {p1} + 内置自管 {p2}）": "Token budget (total {p0} = governable {p1} + host-managed built-ins {p2})",
      "估算 Token 预算构成（全量 ~{p0} = 可治理 ~{p1} + 内置自管 ~{p2}）": "Estimated token budget (total ~{p0} = governable ~{p1} + host-managed built-ins ~{p2})",
      "字符预算构成（全量 {p0} 字符 = 可治理 {p1} + 内置自管 {p2}）": "Character budget (total {p0} = governable {p1} + host-managed built-ins {p2})",
      "精简省下 {p0}": "Slim saves {p0}",
      "常驻、精简省下、按需折叠、禁用与内置自管占比条": "Share of resident, slim savings, folded on demand, blocked and host-managed built-ins",
      "常驻 {p0}": "Resident {p0}",
      "目录开销 {p0}": "Catalog cost {p0}",
      "按需折叠 {p0}": "Folded on demand {p0}",
      "禁用 {p0}": "Blocked {p0}",
      "内置自管 {p0}": "Host-managed built-ins {p0}",
      "按需已折叠 {p0}": "Folded on demand {p0}",
      "按需目录的 {p0}（{p1} 字符）不计入本比例，它作为额外开销已从「真实净节省」中扣除；该数值按已保存的目录文本计，保存策略后随新的按需集合更新。": "The catalog's {p0} ({p1} chars) is not part of this ratio: it is charged as extra overhead and already subtracted from the true net saving. The number counts the saved catalog text and follows the new on-demand set once the policy is saved.",
      "按需目录的约 {p0} tok（{p1} 字符）不计入本比例，它作为额外开销已从「真实净节省」中扣除；该数值按已保存的目录文本计，保存策略后随新的按需集合更新。": "The catalog's ~{p0} tok ({p1} chars) are not part of this ratio: they are charged as extra overhead and already subtracted from the true net saving. The number counts the saved catalog text and follows the new on-demand set once the policy is saved.",
      "按需目录的 {p0} 字符不计入本比例，它作为额外开销已从「真实净节省」中扣除；该数值按已保存的目录文本计，保存策略后随新的按需集合更新。": "The catalog's {p0} characters are not part of this ratio: they are charged as extra overhead and already subtracted from the true net saving. The number counts the saved catalog text and follows the new on-demand set once the policy is saved.",
      "按需目录的 {p0}（{p1} 字符）作为额外开销已从「含目录」中扣除；该数值按已保存的目录文本计，保存策略后随新的按需集合更新。": "The catalog's {p0} ({p1} chars) is charged as extra overhead and already subtracted from saving incl. catalog; the number counts the saved catalog text and follows the new on-demand set once the policy is saved.",
      "该模式不生成按需目录，目录开销为零。": "This mode builds no catalog, so the catalog cost is zero.",
      "按工具簇分布": "Distribution by cluster",
      "工具数": "Tools",
      "总 Tokens": "Total tokens",
      "总 tokens": "Total tokens",
      "总字符": "Total chars",
      "均使用率": "Average usage",
      "均使用率 = 该工具簇内各工具使用率的算术平均值；单个工具的使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见或调用过该工具的会话数": "Average usage = arithmetic mean of each tool's usage rate in this cluster; a tool's usage rate = sampled sessions that called it ÷ sampled sessions where it was visible or called",
      "Top 10 最占 Tokens 工具": "Top 10 largest tools (tokens)",
      "Top 10 最占 tokens 工具": "Top 10 largest tools (est. tokens)",
      "Top 10 最占字符工具": "Top 10 largest tools",
      "字符数": "Chars",
      "当前态": "Current state",
      "当前状态：未初始化（零干预）": "Current state: not initialized (zero intervention)",
      "尚未保存任何治理配置；启动时未扫描历史会话，也未预热预设视图。": "No governance configuration is saved yet; startup scanned no sessions and warmed no preset view.",
      "所有预设当前保持「直通」：不裁剪工具、不注入按需加载器、不输出目录段。": "Every preset is passthrough: no tool is cropped, no on-demand loader is injected and no catalog section is emitted.",
      "先做一次环境盘点，看清各预设的工具占用，再决定启用范围。": "Run an inventory first to see what each preset costs, then decide what to enable.",
      "正在扫描环境与会话日志…": "Scanning the environment and session logs…",
      "开始环境扫描": "Start environment scan",
      "只读扫描，不改动任何配置或会话": "Read-only scan; it changes no configuration and no session",
      "上游 {p0}": "Upstream {p0}",
      "豁免 {p0}": "Exempt {p0}",
      "采样会话中可见该预设工具的会话里，调用过任一工具的平均比例": "Average share of sampled sessions that called any tool, among sessions where these preset tools were visible",
      "暂无历史会话日志（0 个采样会话）。向导将按工具定义字符体积给出保守推荐，不影响后续启用。": "No session log is available (0 sampled sessions). The wizard recommends conservatively from definition size, and later enablement is unaffected.",
      "已盘点": "Inventoried",
      "个预设 · 历史采样": " presets · historical sampling",
      "个会话": " sessions",
      "重扫中…": "Rescanning…",
      "重新扫描": "Rescan",
      "首轮 Tokens": "First-turn tokens",
      "首轮 tokens": "First-turn tokens",
      "首轮字符": "First-turn chars",
      "命中覆盖": "Overrides used",
      "展开预览将按需折叠的工具（共 {p0} 项）": "Preview the {p0} tools that will be folded on demand",
      "屏蔽其余 {p0} 项全局工具 · 净省 {p1}%": "Block the other {p0} global tools · net saving {p1}%",
      "屏蔽其余 {p0} 项全局工具 · 净节省 {p1}%": "Block the other {p0} global tools · net saving {p1}%",
      "预计常驻 {p0} · 按需 {p1} 项 · 净节省 {p2}%": "Expected resident {p0} · on demand {p1} tools · net saving {p2}%",
      " · 含目录 {p0}%": " · incl. catalog {p0}%",
      " · 含目录 {p0}": " · incl. catalog {p0}",
      "其余全局工具均由内置自管，本层无需屏蔽": "Every other global tool is host-managed, so this layer blocks nothing",
      "预计常驻 {p0} · 按需 {p1} 项 · 净省 {p2}%": "Expected resident {p0} · on demand {p1} tools · net saving {p2}%",
      "预计常驻 ~{p0} tok · 按需 {p1} 项 · 净省 {p2}%": "Expected resident ~{p0} tok · on demand {p1} tools · net saving {p2}%",
      "预计常驻 {p0} 字符 · 按需 {p1} 项 · 净省 {p2}%": "Expected resident {p0} chars · on demand {p1} tools · net saving {p2}%",
      "仅保留预设自带 {p0} · {p1}": "Preset tools only {p0} · {p1}",
      "保持直通（零干预，不裁剪、不注入装载器）": "Stay passthrough (zero intervention: no cropping, no loader)",
      "{p0} 是否启用工具治理": "{p0}: enable tool governance",
      "{p0} 治理方式": "{p0} strategy",
      "治理方式：按需披露（PTC 预设不支持预设隔离）": "Strategy: on-demand disclosure (PTC presets cannot isolate preset tools)",
      "推荐：{p0}": "Recommended: {p0}",
      "已按当前保存策略预填；取消不会改动现有配置。需要恢复出厂保守建议时点「套用保守推荐」。": "Prefilled from the saved policy; cancelling changes nothing. Click Apply conservative recommendation to return to the factory default.",
      "已启用治理": "Governance enabled",
      "个预设 · 预计首轮节省": " presets · expected first-turn saving",
      "{p0}%（-{p1}）": "{p0}% (-{p1})",
      "{p0}%（-~{p1} tok）": "{p0}% (-~{p1} tok)",
      "{p0}%（-{p1} 字符）": "{p0}% (-{p1} chars)",
      "套用保守推荐": "Apply conservative recommendation",
      "全部设为直通": "Set all to passthrough",
      "零干预（不写裁剪项）": "Zero intervention (no cropping entries)",
      "预计常驻 ~{p0} tok · 净省 {p1}%": "Expected resident ~{p0} tok · net saving {p1}%",
      "预计常驻 {p0} · 净省 {p1}%": "Expected resident {p0} · net saving {p1}%",
      "预计常驻 {p0} · 净节省 {p1}%": "Expected resident {p0} · net saving {p1}%",
      "按需目录衔接（零等待生效）": "Catalog hand-off (effective immediately)",
      "内置出厂表 + 规则截断": "Built-in factory table + rule truncation",
      "已选「治理」的预设将立即使用内置出厂摘要与确定性边界截断生成静态目录，不在向导内调用模型，避免耗时或缺少模型凭据阻塞初始化。": "Presets set to Governance get their static catalog immediately from the built-in factory summaries and deterministic truncation. No model is called inside the wizard, so a slow call or a missing credential cannot block setup.",
      "启用后自动跳转至「按需目录」页，便于顺手用模型润色摘要": "After enabling, jump to the on-demand catalog so the summaries can be polished with a model right away",
      "当前所有预设均保持直通；确认后将写入空策略，标记已完成初始化并保持零干预。": "Every preset stays passthrough; confirming writes an empty policy, marks setup complete and keeps zero intervention.",
      "目标模式": "Target mode",
      "预计效果": "Expected effect",
      "查看将要原子写入的配置预览{p0}": "Preview the configuration that will be written atomically{p0}",
      "取消并返回": "Cancel and go back",
      "跳过，直接进入高级配置": "Skip to the advanced panel",
      "工具治理 · 重新运行初始化向导": "Tool Governance · Re-run setup",
      "工具治理 · 初始化向导": "Tool Governance · Setup",
      "已按当前保存策略预填；取消不会改动现有配置。": "Prefilled from the saved policy; cancelling changes nothing.",
      "安装后默认零干预，完成以下 3 步盘点与选择后才会写入配置并生效。": "Installed with zero intervention; nothing is written until you finish these 3 inventory and choice steps.",
      "初始化步骤": "Setup steps",
      "环境盘点": "Inventory",
      "初始策略": "Initial policy",
      "确认生效": "Confirm",
      "第 1 / 3 步 · 环境盘点": "Step 1 / 3 · Inventory",
      "← 上一步": "← Back",
      "保存并更新配置": "Save and update the configuration",
      "初始化并启用": "Initialize and enable",
      "下一步：选择初始策略 →": "Next: choose the initial policy →",
      "下一步：确认生效 →": "Next: confirm →",
      "采样自最近 {p0} 个会话": "Sampled from the last {p0} sessions",
      "{p0} 工具 · {p1}": "{p0} tools · {p1}",
      "{p0} 工具 · ~{p1} tok": "{p0} tools · ~{p1} tok",
      "采样自最近 {p0} 个会话 · 全量定义 {p1} 字符 · 按英文 0.3 / 中文 0.6 tok/字估算": "Sampled from last {p0} sessions · {p1} chars total · estimated at 0.3 ASCII / 0.6 non-ASCII tok/char",
      "{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考": "{p0} chars · estimated at 0.3 tok/char (ASCII) and 0.6 tok/char (non-ASCII); for reference only",
      "{p0} 工具 · {p1}字": "{p0} tools · {p1} chars",
      "刷新中…": "Refreshing…",
      "扫描工具": "Scan tools",
      "更多操作": "More actions",
      "刷新状态": "Refresh state",
      "重新运行初始化向导": "Re-run setup",
      "关闭面板": "Close panel",
      "已跳过初始化且尚未保存配置，所有预设仍保持直通零干预。": "Setup was skipped and nothing is saved, so every preset stays passthrough with zero intervention.",
      "启动向导": "Start setup",
      "主视图": "Main views",
      "策略": "Policy",
      "工具名": "Tool name",
      "存在未保存改动": "Unsaved changes exist",
      "统计": "Statistics",
      "预设「{p0}」已不在当前注册表中，其配置不参与任何裁剪。": "Preset \"{p0}\" is no longer registered, so its configuration crops nothing.",
      "清理该预设的残留配置": "Remove this preset's leftover configuration",
      "预设「{p0}」的注册记录已损坏，宿主不会加载它。": "Preset \"{p0}\" has a broken registration and the host will not load it.",
      "下方策略仍可编辑与保存，但只有在预设恢复后才会生效；统计页该行的数字为推算值，不代表实际生效。": "The policy below can still be edited and saved, but it only takes effect once the preset recovers; the statistics row is a projection, not an active state.",
      "治理子视图": "Governance views",
      "工具列表": "Tool list",
      "策略未保存": "Policy unsaved",
      "精简描述（{p0}）": "Slim descriptions ({p0})",
      "待补 {p0}": "Needs copy {p0}",
      "按需目录（{p0}）": "On-demand catalog ({p0})",
      "摘要未保存": "Catalog unsaved",
      "查看统计 →": "View statistics →",
      "提示：当前常驻暴露工具数为 {p0} 项（超过 {p1} 项建议值），可能影响稀疏/轻量模型的选工具精度；该提示不阻断保存，可直接保存或将低频工具设为「按需」。": "Note: {p0} tools are exposed as resident (above the suggested {p1}), which can hurt tool selection on sparse or lightweight models. This does not block saving; save as is, or set low-frequency tools to On demand.",
      "该预设使用 PTC 根：无法枚举预设自带绑定，已降级为不裁剪。": "This preset runs on a PTC root, so its own bindings cannot be enumerated; it degrades to no cropping.",
      "保留定义": "Kept by definition",
      "· 将屏蔽": " · will block",
      "个全局工具（去重后）": " global tools (deduplicated)",
      "· 净节省": " · net saving",
      "详细统计 →": "Detailed statistics →",
      "预设自带工具（只读）": "Preset's own tools (read-only)",
      "{p0} 个，始终保留": "{p0} tools, always kept",
      "额外保留": "Extra allow-list",
      "输入工具名": "Enter a tool name",
      "添加额外保留工具名": "Add an extra allowed tool name",
      "添加": "Add",
      "支持逐个工具名": "One tool name at a time",
      "前缀保留": "Prefix allow-list",
      "例如 maid_ 或 mcp__github__": "e.g. maid_ or mcp__github__",
      "添加前缀保留": "Add a prefix",
      "按前缀保留一组工具": "Keep a group of tools by prefix",
      "将被屏蔽": "Will be blocked",
      "{p0} / {p1} 个可裁剪全局工具": "{p0} / {p1} croppable global tools",
      "屏蔽列表：{p0}。已纳入前缀保留规则并去重；改动对主会话与同预设子代理同时生效。": "Blocked list: {p0}. Prefix allow-list rules are folded in and deduplicated; the change applies to the main session and same-preset subagents together.",
      "仅保留预设自带工具、单工具额外保留与前缀保留规则命中的工具，其余全局工具一律屏蔽；改动对主会话与同预设子代理同时生效。": "Keeps only the preset's own tools, extra allowed tools, and prefix-matched tools; every other global tool is blocked for both the main session and same-preset subagents.",
      "暂无前缀规则（如 maid_ 或 mcp__github__）": "No prefix rules yet (e.g. maid_ or mcp__github__)",
      "命中 {p0}": "{p0} matched",
      "待匹配": "Pending",
      "命中当前 {p0} 个已安装工具，并对未来新装同前缀工具生效": "Matches {p0} installed tools now and any future tools with this prefix",
      "暂未命中已安装工具，将对未来新装同前缀工具生效": "No installed tools match yet; will apply to future tools with this prefix",
      "移除前缀 {p0}": "Remove prefix {p0}",
      "搜索工具或簇名…": "Search tools or clusters…",
      "全部状态": "All statuses",
      "保留（{p0}）": "Kept ({p0})",
      "屏蔽（{p0}）": "Blocked ({p0})",
      "预设自带（{p0}）": "Preset-owned ({p0})",
      "前缀命中（{p0}）": "Prefix-matched ({p0})",
      "清空额外保留": "Clear extra kept",
      "清空额外保留（{p0}）": "Clear extra kept ({p0})",
      "仅清空单工具额外保留，不影响前缀保留规则": "Clears only per-tool extra kept items; prefix rules stay intact",
      "· 屏蔽": " · blocked",
      "· 前缀命中": " · prefix-matched",
      "预设自带工具": "Preset-owned tools",
      "{p0} 个 · 始终保留": "{p0} · always kept",
      "只读": "Read-only",
      "预设自带": "Preset-owned",
      "预设自带工具，在「仅自带工具」下始终保留": "Preset-owned tool; always kept in Preset-only mode",
      "预设自带工具不可屏蔽": "Preset-owned tools cannot be blocked",
      "全部由前缀规则保留": "All kept by prefix rules",
      "前缀命中": "Prefix",
      "由前缀「{p0}」保留，移除该前缀后可单行屏蔽": "Kept by prefix \"{p0}\"; remove this prefix to block individually",
      "上游自管工具；在「仅自带工具」下未加入白名单时同样会被屏蔽": "Host-managed tool; also blocked in Preset-only mode unless allow-listed",
      "保留": "Keep",
      "屏蔽": "Block",
      "保留：在「仅自带工具」下对该预设可见；屏蔽：从全局工具层裁剪": "Keep: visible to this preset in Preset-only mode; Block: cropped from the global tool layer",
      "预设自带：始终保留；前缀命中：由前缀规则锁定保留；自管：上游自管工具": "Preset-owned: always kept; Prefix: locked kept by a prefix rule; Managed: host-managed tool",
      "{p0} 工具簇白名单策略": "{p0} cluster allow-list policy",
      "{p0} 白名单策略": "{p0} allow-list policy",
      "{p0} 白名单策略（预设自带，不可修改）": "{p0} allow-list policy (preset-owned, read-only)",
      "{p0} 白名单策略（由前缀 {p1} 保留）": "{p0} allow-list policy (kept by prefix {p1})",
      "当前筛选条件下没有匹配的工具。": "No tools match the current filter.",
      "直通模式不注册装载器、不改写提示、不裁剪工具；该预设不写入任何工具状态。": "Passthrough registers no loader, rewrites no prompt and crops no tool; this preset stores no tool state.",
      "当前预计首轮工具定义 {p0}（{p1} 字符）": "The first turn currently carries {p0} ({p1} chars) of tool definitions",
      "当前预计首轮工具定义约 {p0} tok（{p1} 字符）": "The first turn currently carries ~{p0} tok ({p1} chars) of tool definitions",
      "当前预计首轮工具定义约 {p0} 字符": "The first turn currently carries about {p0} characters of tool definitions",
      "（另含内置自管 {p0} 项）。": " (plus {p0} host-managed built-ins).",
      "在「统计」中查看该预设占用分布 →": "See this preset's breakdown under Statistics →",
      "查看配置文件 · {p0}": "View the configuration file · {p0}",
      "UTC 完整时间：{p0}": "Exact UTC time: {p0}",
      "已保存 {p0}": "Saved {p0}",
      "已保存": "Saved",
      "尚未保存配置": "Nothing saved yet",
      "未保存改动操作条": "Unsaved changes bar",
      "目录未保存": "Catalog unsaved",
      "策略未保存 · 还有 {p0} 项精简待补文案": "Policy unsaved · {p0} tools still need slim copy",
      "精简草稿未保存": "Slim draft unsaved",
      "策略与精简草稿未保存": "Policy and slim draft unsaved",
      "切换到「{p0}」处理它的未保存草稿": "Switch to \"{p0}\" to handle its unsaved draft",
      "另有 {p0} 个预设未保存 →": "{p0} other presets have unsaved changes →",
      "撤销": "Discard",
      "补齐这些工具的精简文案后即可保存策略；也可以把对应工具改回「常驻」或「按需」，同样能解除阻塞": "Fill in these tools' slim copy to save the policy; moving the tools back to Resident or On demand also clears the block",
      "去补齐 {p0} 条精简文案 →": "Fill in {p0} slim descriptions →",
      "需先补齐 {p0} 条精简文案后再保存策略": "Fill in {p0} slim descriptions before saving the policy",
      "保存目录": "Save catalog",
      "保存": "Save",
      "摘要覆盖表损坏或版本不兼容，当前未加载任何覆盖。": "The summary override table is corrupt or from an incompatible version; no overrides are loaded.",
      "摘要覆盖表读取失败：{p0}": "Reading the summary override table failed: {p0}",
      "摘要挡位已改为「{p0}」：{p1} 字以内，{p2} 条/批，maxTokens {p3}。": "Summary tier is now \"{p0}\": up to {p1} characters, {p2} per batch, maxTokens {p3}.",
      "下一次起草按新挡位执行，已保存的摘要与当前会话目录不变。": "The next draft follows the new tier; saved summaries and the current session's catalog are unchanged.",
      "保存挡位失败：{p0}": "Saving the tier failed: {p0}",
      "当前预设没有可起草的工具。": "This preset has no tool to draft for.",
      "已起草 {p0} 条工具摘要{p1}{p2}，逐条确认后保存。": "Drafted {p0} tool summaries{p1}{p2}; review each one, then save.",
      "没有可起草的条目，或模型未返回文本。": "There was nothing to draft, or the model returned no text.",
      "起草失败：{p0}": "Drafting failed: {p0}",
      "已重起草「{p0}」，确认后保存。": "Re-drafted \"{p0}\"; save once you are happy with it.",
      "模型没有返回「{p0}」的文本，该行保持不变。": "The model returned no text for \"{p0}\", so that row is unchanged.",
      "重起草失败：{p0}": "Re-drafting failed: {p0}",
      "已重起草「{p0}」簇导语，确认后保存。": "Re-drafted the cluster intro for \"{p0}\"; save once you are happy with it.",
      "模型没有返回「{p0}」的簇导语，当前内容保持不变。": "The model returned no cluster intro for \"{p0}\", so the current text stays.",
      "重起草簇导语失败：{p0}": "Re-drafting the cluster intro failed: {p0}",
      "没有需要保存的改动。": "There is nothing to save.",
      "已保存目录覆盖（修改 {p0} 项，删除 {p1} 项）；当前会话目录保持冻结，新会话生效。": "Saved the catalog overrides ({p0} changed, {p1} removed); the current session's catalog stays frozen and new sessions pick them up.",
      "已放弃按需目录的未保存改动。": "Discarded the unsaved on-demand catalog changes.",
      "正在读取摘要覆盖表…": "Reading the summary override table…",
      "当前预设没有已保存的按需披露工具，按需目录为空。": "This preset has no saved on-demand tools, so the catalog is empty.",
      "搜索工具、簇名或摘要…": "Search tools, clusters or summaries…",
      "搜索按需目录工具": "Search on-demand catalog tools",
      "按目录状态筛选": "Filter by catalog status",
      "全部按需（{p0}）": "All on-demand ({p0})",
      "已覆盖（{p0}）": "Overridden ({p0})",
      "出厂默认（{p0}）": "Factory default ({p0})",
      "未保存改动（{p0}）": "Unsaved changes ({p0})",
      "用 {p0} / {p1} 批量起草（含簇导语）": "Batch draft with {p0} / {p1} (cluster intros included)",
      "起草不可用": "Drafting unavailable",
      "起草中（{p0}/{p1} 批）…": "Drafting ({p0}/{p1} batches)…",
      "已在草稿中恢复出厂摘要并清空簇导语，点击「保存目录」后落盘。": "Factory summaries are back and cluster intros cleared in the draft; click Save catalog to persist them.",
      "恢复出厂": "Reset to factory",
      "摘要挡位": "Summary tier",
      "{p0} 字以内 · {p1} 条/批 · maxTokens {p2}": "up to {p0} chars · {p1} per batch · maxTokens {p2}",
      "{p0} 字以内 · {p1} 条/批": "up to {p0} chars · {p1} per batch",
      "起草摘要使用的模型": "Model used to draft summaries",
      "收起预览": "Hide preview",
      "目录预览（{p0} 字）": "Catalog preview ({p0} chars)",
      "模型起草当前不可用：{p0}。手写摘要不受影响。": "Model drafting is unavailable: {p0}. Writing summaries by hand still works.",
      "未发现可选的模型目录，当前沿用已配置的路线；模型选择不可用。": "No selectable model catalog was found, so the configured route stays in use; the model picker is unavailable.",
      "未发现可选的模型目录。": "No selectable model catalog was found.",
      "目录预览（新会话中模型收到的文本，{p0} · {p1} 字符）": "Catalog preview (the text the model receives in a new session, {p0} · {p1} chars)",
      "目录预览（新会话中模型收到的文本，约 {p0} tok · {p1} 字符）": "Catalog preview (the text the model receives in a new session, ~{p0} tok · {p1} chars)",
      "目录预览（新会话中模型收到的文本，{p0} 字符）": "Catalog preview (the text the model receives in a new session, {p0} chars)",
      "目录预览显示方式": "Catalog preview format",
      "原文": "Raw text",
      "按需目录摘要（点击行展开编辑）": "Catalog summary",
      "字数 / 来源": "Chars / source",
      "没有匹配当前搜索词的按需目录条目。": "No on-demand catalog entry matches the search.",
      "当前筛选下没有按需目录条目。": "No on-demand catalog entry matches this filter.",
      "已有导语": "Has intro",
      "已填": "Filled",
      "导语已改": "Intro edited",
      "内置导语": "Built-in intro",
      "无导语": "No intro",
      "簇导语": "Cluster intro",
      "填写适用场景，如：需要调用该 MCP 扩展能力时加载": "Describe when to load it, e.g. when this MCP extension is needed",
      "{p0} 的簇级导语": "Cluster intro for {p0}",
      "{p0}/80 · {p1}": "{p0}/80 · {p1}",
      "重起草 {p0} 的簇级导语": "Re-draft the cluster intro for {p0}",
      "用 {p0} / {p1} 重起草该簇导语（不改动工具摘要）": "Re-draft this cluster intro with {p0} / {p1} (tool summaries untouched)",
      "重起草": "Re-draft",
      "恢复默认": "Restore default",
      "暂无摘要，点击展开编辑…": "No summary yet; click to expand and edit…",
      "{p0}/120 · {p1}": "{p0}/120 · {p1}",
      "用 {p0} / {p1} 重起草这一条": "Re-draft this entry with {p0} / {p1}",
      "{p0} {p1} 的按需目录摘要": "{p0} {p1} on-demand catalog summary",
      "{p0} 的按需目录摘要": "On-demand catalog summary for {p0}",
      "出厂摘要：{p0}": "Factory summary: {p0}",
      "{p0} / 120 字符": "{p0} / 120 chars",
    }

    /**
     * Chinese dictionary: every key maps to itself.
     *
     * Registering it (rather than relying on the fallback chain) matters: a
     * Chinese reader of a namespace with only an English dictionary would
     * otherwise receive English through the fallback, because the source text
     * lives in the code and not in a dictionary.
     */
    // Short fragments that only ever appear as an argument to another key (a
    // state name inside a sentence, a unit, a parenthesised qualifier). They
    // live in the same dictionary because the arg is translated where it is
    // produced, and a missing entry would leave a Chinese fragment inside an
    // English sentence.
    Object.assign(DICTIONARY_EN, {
      "保护常驻": "Protected residency",
      " · 省{p0}%": " · -{p0}%",
      " · 增{p0}%": " · +{p0}%",
      "（损坏）": " (broken)",
      "（已失效）": " (stale)",
      "（无）": " (none)",
      "（写前自动备份旧配置）": " (the previous configuration is backed up first)",
      "无": "None",
      "与 {p0} 条簇导语": " and {p0} cluster intros",
      "（含已覆盖项，已重新生成）": " (including overridden entries, regenerated)",
      "未知原因": "unknown reason",
      "已改": "edited",
      "未填": "empty",
      "出厂": "factory",
      "生成语言": "Draft language",
      "跟随原文": "Match source",
      "中文": "Chinese",
      "AI 生成与目录框架使用的语言": "Language for AI drafting and catalog template",
      "生成语言已改为「{p0}」。已存或出厂文案需重新起草才会切换语言，新会话目录将自动应用。": "Draft language set to \"{p0}\". Saved or factory entries keep their current text until re-drafted; new sessions will use the matching catalog template.",
      "保存生成语言失败：{p0}": "Saving draft language failed: {p0}",
      "约 {p0} tok": "~{p0} tok",
      "按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考": "Estimated at 0.3 tok/char (ASCII) and 0.6 tok/char (non-ASCII); for reference only",
      "目录预览（{p0} · {p1} 字）": "Catalog preview ({p0} · {p1} chars)",
      "目录预览（约 {p0} tok · {p1} 字）": "Catalog preview (~{p0} tok · {p1} chars)",
      "目录预览（{p0} 字 · 约 {p1} tok）": "Catalog preview ({p0} chars · ~{p1} tok)",
      "自定义摘要：{p0}": "Custom summary: {p0}",
      "原描述：{p0}": "Original description: {p0}",
      "来源：{p0}": "Source: {p0}",
      "全局": "Global",
      "Agent 自有层": "Agent own layer",
      "上游自管": "Upstream-managed",
      "已卸载": "Uninstalled",
      "MCP: {p0}（{p1}）": "MCP: {p0} ({p1})",
    })

    const DICTIONARY_ZH = Object.fromEntries(Object.keys(DICTIONARY_EN).map(key => [key, key]))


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
    // Every label table below is a FUNCTION, not an object. `t` is rebound to the
    // host translator inside `apply`, which runs after this factory body — an
    // object literal built here would freeze the Chinese source text and leave
    // an English UI half-translated. Call them at render time.
    const fallbackTiers = () => [
      { id: 'compact', label: t("紧凑"), max: 14, batch: 24, maxTokens: 1200, descriptionChars: 600 },
      { id: 'standard', label: t("标准"), max: 30, batch: 24, maxTokens: 1600, descriptionChars: 900 },
      { id: 'detailed', label: t("详细"), max: 90, batch: 12, maxTokens: 3200, descriptionChars: 1200 },
    ]

    /** Resolve the tier table, the active tier and its numbers from a draft plan. */
    function summaryTierPlan(plan) {
      const fallbacks = fallbackTiers()
      const labelById = new Map(fallbacks.map(item => [item.id, item.label]))
      const rawTiers = Array.isArray(plan?.tiers) && plan.tiers.length > 0 ? plan.tiers : fallbacks
      const tiers = rawTiers.map(item => ({ ...item, label: labelById.get(item.id) ?? item.label }))
      const active = tiers.some(spec => spec.id === plan?.lengthTier) ? plan.lengthTier : 'standard'
      const spec = tiers.find(item => item.id === active) ?? fallbacks[1]
      return { tiers, active, spec }
    }

    /** Human label for the route a reset actually fell back to. */
    function draftRouteLabel(source) {
      if (source === 'profile') return t("跟随 Profile 默认模型")
      if (source === 'config') return t("跟随插件配置")
      if (source === 'saved') return t("面板保存的模型")
      if (source === 'auxiliary') return t("跟随 DSH 辅助模型")
      return t("暂无可用的起草模型")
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
     * Resolve the single-line summary shown below a tool name in the policy
     * tool list (saved catalog override > factory summary > raw description
     * fallback).
     */
    function toolListSummary(row, summaryOverrides) {
      const name = row?.name
      if (typeof name === 'string' && summaryOverrides !== undefined && summaryOverrides !== null && Object.hasOwn(summaryOverrides, name)) {
        const override = typeof summaryOverrides[name] === 'string' ? summaryOverrides[name].trim() : ''
        if (override.length > 0) return { text: override, isOverride: true }
      }
      const factory = typeof row?.summary === 'string' ? row.summary.trim() : ''
      if (factory.length > 0) return { text: factory, isOverride: false }
      const raw = typeof row?.description === 'string' ? row.description.replace(/\s+/gu, ' ').trim() : ''
      if (raw.length > 0) {
        const clipped = codePointLength(raw) > 90 ? `${truncateCodePoints(raw, 90)}…` : raw
        return { text: clipped, isOverride: false }
      }
      return { text: '', isOverride: false }
    }

    /**
     * Format the human-readable tool origin line for the description tooltip
     * (MCP server or statically scanned plugin + scope layer, degrading to
     * scope layer alone when no package matched).
     */
    function toolSourceLabel(row) {
      const src = row?.source
      if (src === null || src === undefined || typeof src !== 'object') return ''
      const layerMap = {
        global: t("全局"),
        'preset-own': t("预设自带"),
        'agent-own': t("Agent 自有层"),
        'preset-managed': t("预设自管"),
        upstream: t("上游自管"),
        stale: t("已卸载"),
      }
      const layer = typeof src.layer === 'string' && Object.hasOwn(layerMap, src.layer) ? layerMap[src.layer] : ''
      const mcpServer = typeof src.mcpServer === 'string' ? src.mcpServer.trim() : ''
      if (mcpServer.length > 0) {
        return layer.length > 0 ? t("MCP: {p0}（{p1}）", { p0: mcpServer, p1: layer }) : `MCP: ${mcpServer}`
      }
      const plugin = typeof src.plugin === 'string' ? src.plugin.trim() : ''
      if (plugin.length > 0) {
        return layer.length > 0 ? t("{p0}（{p1}）", { p0: plugin, p1: layer }) : plugin
      }
      return layer
    }

    /**
     * Floating tooltip body for a policy tool-list description sub-line:
     * shows the full summary, a bounded excerpt of the original description
     * when it adds detail beyond the summary, and the tool origin when known.
     */
    function toolDescriptionTip(row, summaryInfo) {
      const info = summaryInfo ?? { text: '', isOverride: false }
      const raw = typeof row?.description === 'string' ? row.description.replace(/\s+/gu, ' ').trim() : ''
      const rawPreview = raw.length === 0
        ? ''
        : (codePointLength(raw) > 240 ? `${truncateCodePoints(raw, 240)}…` : raw)
      const head = info.text.length > 0
        ? (info.isOverride ? t("自定义摘要：{p0}", { p0: info.text }) : info.text)
        : ''
      const parts = []
      if (head.length > 0) parts.push(head)
      if (rawPreview.length > 0 && rawPreview !== info.text) {
        parts.push(head.length > 0 ? t("原描述：{p0}", { p0: rawPreview }) : rawPreview)
      } else if (head.length === 0 && rawPreview.length > 0) {
        parts.push(rawPreview)
      }
      const sourceText = toolSourceLabel(row)
      if (sourceText.length > 0) {
        parts.push(t("来源：{p0}", { p0: sourceText }))
      }
      return parts.length > 0 ? parts.join('\n\n') : undefined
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

    /** Soft cap for resident tool count in governance mode (sparse/lightweight model guidance). */
    const SPARSE_MODEL_RESIDENT_SOFT_CAP = 20
    /** Saved deferred tool names, used to tell whether the saved catalog matches a draft. */
    function savedDeferredNames(preset) {
      return (preset?.rows ?? [])
        .filter(row => !row.stale && row.upstream !== true && row.state === 'deferred')
        .map(row => row.name)
        .sort()
    }

    /** True when the saved catalog was built from exactly this deferred set. */
    function catalogMatchesDraft(preset, deferredNames) {
      if (preset?.mode !== 'governance') return false
      const saved = savedDeferredNames(preset)
      const draft = [...deferredNames].sort()
      return saved.length === draft.length && saved.every((name, index) => name === draft[index])
    }

    /**
     * Single budget breakdown of one preset, shared by the policy and the
     * analytics views. Rules:
     * - passthrough ignores stored per-tool states entirely;
     * - preset-only keeps `presetOwn ∪ keep ∪ keepPrefixes` and blocks the rest;
     * - governance applies the draft tri-state;
     * - upstream-managed rows are never resident and count as their own band.
     * `netSaving` counts tool definitions only; `withCatalogSaving` additionally
     * charges the on-demand catalog's own text. `catalogTokens` is the saved
     * catalog text: an unsaved draft cannot know the text the host would build,
     * so when the draft's deferred set differs from the saved one, or the draft
     * carries unsaved summary/cluster-intro edits (`draft.catalogDirty`),
     * `catalogStale` is true and callers mark the value as pending save.
     * @param {object} preset - one `/state` preset entry.
     * @param {{mode: string, tools: Record<string,string>, keep: string[], keepPrefixes: string[], catalogDirty?: boolean}} [draft] - edited draft.
     * @returns {{mode: string, residentChars: number, catalogChars: number, deferredChars: number, disabledChars: number, upstreamChars: number, totalChars: number, deferredCount: number, disabledCount: number, upstreamCount: number, netSaving: number, withCatalogSaving: number, catalogStale: boolean}} breakdown.
     */
    function presetStats(preset, draft) {
      const mode = draft?.mode ?? preset?.mode ?? 'passthrough'
      const rows = preset?.rows ?? []
      let residentChars = 0
      let residentTokens = 0
      let residentCount = 0
      let slimCount = 0
      let slimSavedChars = 0
      let slimSavedTokens = 0
      let activeTotalCount = 0
      let deferredChars = 0
      let deferredTokens = 0
      let disabledChars = 0
      let disabledTokens = 0
      let upstreamChars = 0
      let upstreamTokens = 0
      let deferredCount = 0
      let disabledCount = 0
      let upstreamCount = 0
      const deferredNames = []

      if (mode === 'passthrough') {
        for (const row of rows) {
          if (row.stale) continue
          const tok = rowTokens(row)
          if (row.upstream) {
            upstreamCount += 1
            upstreamChars += row.chars
            upstreamTokens += tok
          } else {
            activeTotalCount += 1
            residentCount += 1
            residentChars += row.chars
            residentTokens += tok
          }
        }
      } else if (mode === 'preset-only') {
        // The blocked set comes from the same function the policy path uses,
        // so the footprint and the item counts describe one population: a
        // tool that is blocked is counted once, its footprint charged once,
        // and a tool that stays visible is counted as resident exactly when
        // the row list would show it as 常驻 (Q2/O2).
        const projection = presetOnlyProjection(preset, draft)
        for (const row of projection.rows) {
          const tok = rowTokens(row)
          if (!row.upstream) activeTotalCount += 1
          if (row.blocked) {
            disabledCount += 1
            disabledChars += row.chars
            disabledTokens += tok
          } else if (row.upstream) {
            upstreamCount += 1
            upstreamChars += row.chars
            upstreamTokens += tok
          } else {
            residentCount += 1
            residentChars += row.chars
            residentTokens += tok
          }
        }
      } else {
        for (const row of rows) {
          if (row.stale) continue
          const state = effectiveState(row, draft?.tools)
          const tok = rowTokens(row)
          if (row.upstream) {
            if (state === 'disabled') {
              disabledCount += 1
              disabledChars += row.chars
              disabledTokens += tok
            } else {
              upstreamCount += 1
              upstreamChars += row.chars
              upstreamTokens += tok
            }
            continue
          }
          activeTotalCount += 1
          if (state === 'deferred') {
            deferredCount += 1
            deferredNames.push(row.name)
            deferredChars += row.chars
            deferredTokens += tok
          } else if (state === 'disabled') {
            disabledCount += 1
            disabledChars += row.chars
            disabledTokens += tok
          } else {
            residentCount += 1
            const saved = state === 'slim' && row.slimStatus === 'ready' && typeof row.slimSavedChars === 'number'
              ? Math.max(0, row.slimSavedChars)
              : 0
            const rawSavedTok = state === 'slim' && row.slimStatus === 'ready'
              ? rowSlimSavedTokens(row)
              : 0
            const savedTok = Math.max(0, rawSavedTok)
            if (state === 'slim' && row.slimStatus === 'ready') slimCount += 1
            slimSavedChars += saved
            slimSavedTokens += savedTok
            residentChars += Math.max(0, row.chars - saved)
            residentTokens += Math.max(0, tok - rawSavedTok)
          }
        }
      }

      const catalogChars = mode === 'governance' && deferredCount > 0 ? (preset?.catalog?.chars ?? 0) : 0
      const catalogTokens = mode === 'governance' && deferredCount > 0 ? catalogTokensOf(preset) : 0
      const catalogStale = mode === 'governance' && deferredCount > 0
        && (draft?.catalogDirty === true || !catalogMatchesDraft(preset, deferredNames))
      const totalChars = residentChars + slimSavedChars + deferredChars + disabledChars
      const totalTokens = residentTokens + slimSavedTokens + deferredTokens + disabledTokens
      const netSaving = totalTokens > 0 ? Math.max(0, 1 - residentTokens / totalTokens) : 0
      // `totalTokens` is the governed budget (it excludes upstream-managed tools
      // this layer cannot crop), which is the same basis as both saving fields.
      // `netSaving` counts tool definitions; `withCatalogSaving` also charges
      // the on-demand catalog text.
      const withCatalogSaving = totalTokens > 0 ? Math.max(0, 1 - (residentTokens + catalogTokens) / totalTokens) : 0
      return {
        mode,
        residentChars,
        residentTokens,
        residentCount,
        slimCount,
        slimSavedChars,
        slimSavedTokens,
        activeTotalCount,
        catalogChars,
        catalogTokens,
        deferredChars,
        deferredTokens,
        disabledChars,
        disabledTokens,
        upstreamChars,
        upstreamTokens,
        totalChars,
        totalTokens,
        // The stacked bar divides by the whole sampled budget; the KPI divides
        // by the governed part. Both numbers are published so neither view has
        // to guess a denominator.
        budgetChars: totalChars + upstreamChars,
        budgetTokens: totalTokens + upstreamTokens,
        deferredCount,
        disabledCount,
        upstreamCount,
        netSaving,
        withCatalogSaving,
        catalogStale,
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

    /**
     * One row-by-row projection of `preset-only` for both the counters and the
     * analytics table.
     *
     * The two consumers used to run their own copies of the keep rules and
     * disagreed: the counters charged an upstream row to `disabledChars` while
     * leaving it out of `activeTotalCount`, and the table marked every upstream
     * row 「内置自管」 even though `presetOnlySets()` blocks it. Returning
     * `blocked` per row keeps the characters, the item counts and the badge on
     * one definition.
     * @param {object} preset - one `/state` preset entry.
     * @param {{mode: string, keep: string[], keepPrefixes: string[]}} [draft] - edited draft.
     * @returns {{rows: Array<object>, total: number, keptCount: number, blockedCount: number, blocked: Array<object>}} projection.
     */
    function presetOnlyProjection(preset, draft) {
      // A draft that omits `keep` means "unchanged", not "keep nothing".
      const effectiveDraft = {
        keep: draft?.keep ?? preset?.keep ?? [],
        keepPrefixes: draft?.keepPrefixes ?? preset?.keepPrefixes ?? [],
      }
      const live = (preset?.rows ?? []).filter(row => !row.stale)
      const blockedNames = new Set(presetOnlyBlocked(live, preset?.presetOwn, effectiveDraft).blocked.map(row => row.name))
      const rows = live.map(row => ({ ...row, blocked: blockedNames.has(row.name) }))
      // `total` counts every row this layer may crop; reserved and own-layer
      // rows stay outside it because disabling them cannot succeed.
      const total = rows.filter(row => !row.reserved && !row.exempt).length
      return {
        rows,
        // Same meaning as `presetOnlyBlocked()`: kept and blocked both divide
        // the croppable set, so `keptCount + blockedCount === total`.
        total,
        keptCount: total - blockedNames.size,
        blockedCount: blockedNames.size,
        // The blocked rows themselves, for callers that list the names.
        blocked: rows.filter(row => row.blocked),
      }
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
      chat: 'preset-only',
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
        if (subagentScopes()[draft.subagents] !== undefined) {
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
    const modeLabels = () => ({
      passthrough: t("直通"),
      governance: t("按需披露"),
      'preset-only': t("仅自带工具"),
    })
    const topModeLabels = () => ({
      passthrough: t("直通"),
      governance: t("治理"),
    })
    const strategyLabels = () => ({
      governance: t("按需披露（常用常驻，其余按需展开）"),
      'preset-only': t("仅自带工具（禁用其余扩展工具）"),
    })
    // Governance scope over subagents (`fork-only` default, or `all`).
    const subagentScopes = () => ({
      'fork-only': t("含分叉子代理"),
      all: t("含全部子代理"),
    })
    const subagentHints = () => ({
      'fork-only': t("主会话与分叉子代理共用策略以保缓存；独立子代理不受限。"),
      all: t("主会话与所有子代理共用本页策略，独立子代理也会按需披露并受彻底屏蔽限制。"),
    })
    // Built-in preset ids stay the technical key for API paths and storage;
    // the Chinese UI shows a localized name instead of the id.
    const presetDisplayNames = () => ({
      standard: t("标准模式"),
      chat: t("聊天模式"),
      ptc: t("PTC 模式"),
      minimal: t("极简模式"),
      cordis: t("创造模式"),
    })

    /** Chinese display name for a preset; custom presets keep their own name. */
    function presetLabel(preset) {
      if (preset === undefined || preset === null) return ''
      return presetDisplayNames()[preset.id] ?? preset.name ?? preset.id
    }
    const modeHints = () => ({
      passthrough: t("已直通：全量加载所有工具，不做任何裁剪。"),
      governance: t("按需披露：完整常驻 / 精简常驻 / 按需披露 / 彻底屏蔽四态；按需工具只增不减，作用范围由子代理选项决定。"),
      'preset-only': t("仅保留预设自带工具与白名单，其余扩展工具对主会话与子代理一律禁用。"),
    })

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
    const stateLabels = () => ({
      resident: t("常驻"),
      slim: t("精简"),
      deferred: t("按需"),
      disabled: t("禁用"),
    })
    /**
     * Status-filter option labels, shared by the dropdown and the empty state
     * so the guidance can only name options that actually exist.
     */
    const filterLabels = () => ({
      all: t("全部"),
      resident: t("常驻"),
      slim: t("精简"),
      deferred: t("按需"),
      disabled: t("禁用"),
      configured: t("已配置"),
    })
    /**
     * Slim-view filter options. The empty state quotes these exact labels, so a
     * user is never sent looking for an option the dropdown does not offer.
     */
    /** Tab ids in visual order, shared by the ARIA wiring and the key handler. */
    const TOP_TAB_IDS = ['config', 'stats']
    const SUB_TAB_IDS = ['policy', 'slim', 'summaries']

    const slimFilterLabels = () => ({
      all: t("全部"),
      pending: t("待补齐"),
      recommend: t("可精简"),
      ready: t("已有文案"),
      stale: t("已陈旧"),
    })
    const TOKEN = {
      text: 'var(--dsw-alias-label-primary, #1f2328)',
      sub: 'var(--dsw-alias-label-secondary, #57606a)',
      muted: 'var(--dsh-tg-label-tertiary, var(--dsw-alias-label-tertiary, #57606a))',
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
      // values clear WCAG AA 4.5:1 **on both surfaces the panel uses** — layer-1
      // and surface-2 (hover / expanded rows), which is why dark error is not
      // red-400 (3.68:1 on surface-2):
      //   ok    light #15803d 5.02 / 4.64 · dark green-400 8.03 / 6.19
      //   warn  light #b45309 5.02 / 4.64 · dark amber-400 8.21 / 6.32
      //   error light #cf222e 5.36 / 4.95 · dark #ff8a8a    6.92 / 5.33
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
[data-tg-scope],[data-tg-scope] *{box-sizing:border-box}
[data-tg-scope]{container-type:inline-size;container-name:tg;--dsh-tg-tone-ok:#15803d;--dsh-tg-tone-warn:#b45309;--dsh-tg-tone-error:#cf222e}
body[data-ds-dark-theme] [data-tg-scope]{--dsh-tg-tone-ok:var(--dsw-static-green-400,#4ed17e);--dsh-tg-tone-warn:var(--dsw-static-amber-400,#f7ad31);--dsh-tg-tone-error:#ff8a8a}
/* Secondary surface & light tertiary text: the host sets bg-layer-1 and bg-layer-2
   to the same white in the light theme, and its tertiary label (#81858c) sits below
   WCAG AA 4.5:1 on light surfaces (3.71:1 on white, 3.42:1 on surface-2). Scoped
   overrides raise light tertiary text to #57606a (6.37:1 / 5.89:1) while dark mode
   keeps the host token (7.36:1 / 5.47:1). */
[data-tg-scope]{--dsh-tg-surface-2:var(--dsw-static-neutral-bluish-60,#f5f6f7);--dsh-tg-label-tertiary:#57606a}
body[data-ds-dark-theme] [data-tg-scope]{--dsh-tg-surface-2:var(--dsw-alias-bg-layer-3,#38383c);--dsh-tg-label-tertiary:var(--dsw-alias-label-tertiary,#9aa4b2)}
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
@media (hover:hover){.dsh-tg-subtab:hover{color:var(--dsw-alias-label-primary,#1f2328);background:var(--dsw-alias-bg-layer-1,#fff)}}
.dsh-tg-subtab[aria-selected="true"]{border-color:var(--dsw-alias-border-l1,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-brand-primary,#0969da);font-weight:600}
.dsh-tg-alert-close{border:none;background:transparent;color:inherit;opacity:.7;font-size:15px;line-height:1;padding:1px 4px;border-radius:4px;cursor:pointer;flex-shrink:0}
@media (hover:hover){.dsh-tg-alert-close:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08))}}
.dsh-tg-alert-close:focus-visible{outline:1px solid currentColor;outline-offset:1px}
.dsh-tg-dirty-dot{width:7px;height:7px;border-radius:999px;background:var(--dsw-alias-state-warn-primary,#9a6700);display:inline-block;flex-shrink:0}
.dsh-tg-tabpanel{display:flex;flex-direction:column;gap:10px;min-width:0}
.dsh-tg-pane{flex-direction:column;gap:10px;min-width:0}
.dsh-tg-kpi-delta{font-size:10px;color:var(--dsh-tg-tone-warn,#b45309);font-variant-numeric:tabular-nums}
.dsh-tg-input,.dsh-tg-select,.dsh-tg-textarea{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:6px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;padding:4px 8px;min-width:0}
.dsh-tg-input:focus-visible,.dsh-tg-select:focus-visible,.dsh-tg-textarea:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:0}
.dsh-tg-textarea{width:100%;resize:vertical;line-height:1.45;min-height:46px;font-family:inherit}
.dsh-tg-toolbar{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;min-width:0}
.dsh-tg-toolbar .dsh-tg-btn{padding:4px 8px;flex-shrink:0;white-space:nowrap}
.dsh-tg-toolbar .dsh-tg-select{flex-shrink:0;max-width:168px;height:26px;padding:3px 6px;white-space:nowrap}
.dsh-tg-toolbar > .dsh-tg-tip-wrap{flex-shrink:0}

.dsh-tg-search-wrap{position:relative;flex:1 1 100px;min-width:96px;display:flex;align-items:center}
.dsh-tg-search-input{width:100%;padding-right:24px}
.dsh-tg-search-clear{position:absolute;right:4px;border:none;background:transparent;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));cursor:pointer;font-size:14px;line-height:1;padding:2px 5px;border-radius:4px}
@media (hover:hover){.dsh-tg-search-clear:hover{color:var(--dsw-alias-label-primary,#1f2328);background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08))}}
.dsh-tg-search-clear:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:0}
.dsh-tg-config-strip{display:flex;flex-direction:column;gap:6px;padding:7px 10px;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));font-size:11px;color:var(--dsw-alias-label-secondary,#57606a)}
.dsh-tg-config-row{display:flex;align-items:center;justify-content:space-between;gap:6px 12px;flex-wrap:wrap;min-width:0}
.dsh-tg-config-strip .dsh-tg-input{height:24px;padding:2px 6px;font-size:11px}
.dsh-tg-config-strip .dsh-tg-btn{height:24px;padding:0 8px;font-size:11px;line-height:1;display:inline-flex;align-items:center}
.dsh-tg-model-select{flex:0 1 240px;max-width:240px;height:24px;line-height:18px;padding:2px 6px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-tg-field-atom{display:inline-flex;align-items:center;gap:6px;flex-wrap:nowrap;white-space:nowrap;min-width:0;max-width:100%}
.dsh-tg-slim-row{display:grid;grid-template-columns:minmax(100px,136px) minmax(0,1fr) 100px 58px 96px;align-items:center;gap:6px 8px;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);cursor:pointer}
@media (hover:hover){.dsh-tg-slim-row:hover{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}}
.dsh-tg-slim-row.is-expanded{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-sum-row{display:grid;grid-template-columns:minmax(104px,140px) minmax(0,1fr) 90px 104px;align-items:center;gap:6px 8px;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);cursor:pointer}
@media (hover:hover){.dsh-tg-sum-row:hover{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}}
.dsh-tg-sum-row.is-expanded{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-slim-row.dsh-tg-tool-head,.dsh-tg-sum-row.dsh-tg-tool-head{cursor:default;border-top:none}
.dsh-tg-slim-row > .dsh-tg-num{white-space:nowrap;line-height:1.25}
.dsh-tg-sum-row > .dsh-tg-num{white-space:normal;line-height:1.25}
.dsh-tg-preview-line{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dsh-tg-preview-line.is-empty{color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));font-style:italic}
.dsh-tg-inline-editor{padding:8px 12px 10px 18px;border-top:1px dashed var(--dsw-alias-border-l2,#eaeef2);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));display:flex;flex-direction:column;gap:6px}
.dsh-tg-row-actions{display:inline-flex;align-items:center;justify-content:flex-end;gap:4px;white-space:nowrap}
.dsh-tg-slim-row .dsh-tg-row-actions .dsh-tg-btn:not(.dsh-tg-btn-primary),.dsh-tg-sum-row .dsh-tg-row-actions .dsh-tg-btn:not(.dsh-tg-btn-primary){border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);padding:3px 6px}
@media (hover:hover){.dsh-tg-slim-row .dsh-tg-row-actions .dsh-tg-btn:not(.dsh-tg-btn-primary):hover:not(:disabled),.dsh-tg-sum-row .dsh-tg-row-actions .dsh-tg-btn:not(.dsh-tg-btn-primary):hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08));border-color:transparent;color:var(--dsw-alias-label-primary,#1f2328)}}
.dsh-tg-cluster-hint-inline{padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));display:flex;align-items:center;gap:8px;font-size:11px;flex-wrap:wrap}
.dsh-tg-cluster-hint-inline .dsh-tg-input{flex:1 1 180px;height:26px;padding:2px 8px}
.dsh-tg-cluster-list{display:flex;flex-direction:column;gap:8px}
.dsh-tg-cluster{border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;overflow:visible}
.dsh-tg-cluster.is-pinned{border-color:color-mix(in srgb,var(--dsh-tg-tone-ok,#15803d) 35%,var(--dsw-alias-border-l2,#eaeef2))}
.dsh-tg-cluster-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));flex-wrap:wrap;border-radius:7px 7px 0 0}
.dsh-tg-cluster-head:only-child,.dsh-tg-cluster.is-collapsed .dsh-tg-cluster-head{border-radius:7px}
.dsh-tg-cluster > :last-child{border-bottom-left-radius:7px;border-bottom-right-radius:7px}
.dsh-tg-cluster-toggle{display:inline-flex;align-items:center;gap:6px;border:none;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);padding:2px 4px;font-size:12px;font-weight:600;text-align:left;cursor:pointer}
@media (hover:hover){.dsh-tg-cluster-toggle:hover{color:var(--dsw-alias-brand-primary,#0969da)}}
.dsh-tg-tool{display:grid;grid-template-columns:minmax(0,1fr) 56px 46px 70px 206px;align-items:center;gap:6px 6px;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2)}
.dsh-tg-tool.is-preset-only{grid-template-columns:minmax(0,1fr) 56px 46px 84px 108px}
@media (hover:hover){.dsh-tg-tool:hover{background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}}
.dsh-tg-tool-head{position:sticky;top:0;z-index:16;border:none;border-bottom:1px solid var(--dsw-alias-border-l2,#eaeef2);background:var(--dsw-alias-bg-layer-1,#fff);padding-top:4px;padding-bottom:6px;border-radius:0;box-shadow:none}
@media (hover:hover){.dsh-tg-tool-head:hover{background:var(--dsw-alias-bg-layer-1,#fff)}}
.dsh-tg-col-head{font-size:11px;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));white-space:nowrap;cursor:help;min-width:0;overflow:hidden;text-overflow:ellipsis}
.dsh-tg-tool-name-cell{display:flex;align-items:center;gap:6px;min-width:0;overflow:visible}
.dsh-tg-tool > .dsh-tg-tool-name-cell{flex-direction:column;align-items:flex-start;gap:2px}
.dsh-tg-tool-name-row{display:flex;align-items:center;gap:6px;min-width:0;max-width:100%;overflow:visible}
.dsh-tg-tool-name{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:0 1 auto;min-width:0}
.dsh-tg-tool-desc{font-size:11px;line-height:1.35;color:var(--dsw-alias-label-secondary,#57606a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;cursor:help}.dsh-tg-tool-desc:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:1px;border-radius:4px}
.dsh-tg-tool-badges{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:3px;min-width:0;overflow:visible}
.dsh-tg-tool-badges > *{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-tg-tool-badges > .dsh-tg-tip-wrap{overflow:visible}
.dsh-tg-tip-wrap{position:relative;display:inline-flex;align-items:center;min-width:0;max-width:100%}
.dsh-tg-tip-wrap.is-name{flex:0 1 auto}
.dsh-tg-tip-trigger{cursor:help;outline:none;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-tg-tip-trigger:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:1px;border-radius:4px}
.dsh-tg-popover{position:absolute;bottom:calc(100% + 6px);right:0;z-index:40;width:max-content;max-width:260px;padding:7px 9px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.28));font-size:11px;line-height:1.45;font-weight:400;text-align:left;white-space:normal;word-break:break-word;pointer-events:none;opacity:0;visibility:hidden;transform:translateY(2px);transition:opacity .08s ease,transform .08s ease}
.dsh-tg-tip-wrap.is-left > .dsh-tg-popover{left:0;right:auto}
.dsh-tg-tip-wrap.is-below > .dsh-tg-popover{top:calc(100% + 6px);bottom:auto;transform:translateY(-2px)}
@media (hover:hover){.dsh-tg-tip-wrap:hover > .dsh-tg-popover{opacity:1;visibility:visible;transform:translateY(0)}}
.dsh-tg-tip-wrap:focus-within > .dsh-tg-popover{opacity:1;visibility:visible;transform:translateY(0)}
[data-tg-tip]{cursor:help}
/* Tooltips live on body, not inside the panel: a narrow scroll pane used to
   clip the absolutely positioned ::after bubble and cut off its left edge. */
.dsh-tg-floating-tip{position:fixed;z-index:9999;box-sizing:border-box;width:max-content;max-width:min(320px,calc(100vw - 16px));padding:6px 8px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.28));font-size:11px;line-height:1.45;font-weight:400;text-align:left;white-space:pre-line;word-break:break-word;pointer-events:none;visibility:hidden;opacity:0;transition:opacity .08s ease}
.dsh-tg-popover-code{display:block;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));margin-bottom:2px}
.dsh-tg-popover-title{display:block;font-weight:600;color:var(--dsw-alias-label-primary,#1f2328);margin-bottom:2px}
.dsh-tg-popover-body{display:block;color:var(--dsw-alias-label-secondary,#57606a)}
.dsh-tg-popover-warn{display:block;color:var(--dsh-tg-tone-warn,#b45309);margin-top:3px;font-weight:500}
.dsh-tg-tool > .dsh-tg-num{overflow:hidden;text-overflow:ellipsis;min-width:0}
.dsh-tg-num{font-size:11px;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.dsh-tg-seg{display:inline-flex;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:6px;overflow:hidden;justify-self:end}
.dsh-tg-seg-btn{border:none;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font-size:11px;padding:3px 5px;cursor:pointer;white-space:nowrap}
@media (hover:hover){.dsh-tg-seg-btn:hover:not(:disabled){background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));color:var(--dsw-alias-label-primary,#1f2328)}}
.dsh-tg-seg-btn[aria-pressed="true"]{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#0969da));color:var(--dsw-alias-label-primary-foreground,#fff);font-weight:600}
.dsh-tg-tool .dsh-tg-seg-btn[aria-pressed="true"],.dsh-tg-cluster-head .dsh-tg-seg-btn[aria-pressed="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#0969da) 15%,transparent);color:var(--dsw-alias-brand-primary,#0969da);font-weight:600}
body[data-ds-dark-theme] .dsh-tg-tool .dsh-tg-seg-btn[aria-pressed="true"],body[data-ds-dark-theme] .dsh-tg-cluster-head .dsh-tg-seg-btn[aria-pressed="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#e07a5f) 18%,transparent);color:var(--dsw-alias-brand-primary,#e07a5f)}
.dsh-tg-seg-btn:disabled{opacity:.45;cursor:not-allowed}
.dsh-tg-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.dsh-tg-chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--dsw-alias-border-l1,#d0d7de);border-radius:999px;padding:1px 8px;font-size:11px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa))}
.dsh-tg-chip-meta{color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));font-size:10.5px}
.dsh-tg-chip-rm{border:none;background:transparent;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));cursor:pointer;padding:0 2px;font-size:12px;line-height:1}
@media (hover:hover){.dsh-tg-chip-rm:hover{color:var(--dsw-alias-state-error-primary,#cf222e)}}
.dsh-tg-prefix-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 10px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2,#eaeef2);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));font-size:12px}
.dsh-tg-prefix-bar .dsh-tg-chips{flex:1 1 auto;min-width:0}
.dsh-tg-prefix-bar .dsh-tg-chip{background:var(--dsw-alias-bg-layer-1,#fff)}
.dsh-tg-prefix-label{font-weight:600;color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap;font-size:11.5px}
.dsh-tg-prefix-add{display:inline-flex;align-items:center;gap:4px;margin-left:auto}
.dsh-tg-prefix-add .dsh-tg-input{width:158px;height:24px;padding:2px 8px;font-size:11.5px;background:var(--dsw-alias-bg-layer-1,#fff)}
.dsh-tg-prefix-add .dsh-tg-btn{height:24px;padding:0 8px;font-size:11.5px}
.dsh-tg-summary-item{border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);padding-top:8px;display:flex;flex-direction:column;gap:4px}
.dsh-tg-cluster-summary{border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px;overflow:hidden;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);min-width:0}
.dsh-tg-cluster-summary-head{width:100%;border:0;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:8px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;text-align:left;color:var(--dsw-alias-label-primary,#1f2328);font:inherit}
@media (hover:hover){.dsh-tg-cluster-summary-head:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08))}}
.dsh-tg-cluster-summary-body{padding:10px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-1,#fff);min-width:0}
.dsh-tg-cluster-hint{padding:8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,#eaeef2);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));display:flex;flex-direction:column;gap:5px;min-width:0}
.dsh-tg-details{border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:6px;padding:6px 10px;font-size:11px;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a))}
.dsh-tg-details summary{cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;list-style:none;min-width:0;overflow:hidden}
.dsh-tg-details summary::-webkit-details-marker{display:none}
.dsh-tg-details-title{display:block;flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-tg-details-title::before{content:'▸';display:inline-block;margin-right:5px;transition:transform .12s ease}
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
.dsh-tg-top-tabs{display:flex;gap:26px;border-bottom:1px solid var(--dsw-alias-border-l2,#eaeef2);margin-bottom:0}
.dsh-tg-top-tab{display:inline-flex;align-items:center;gap:6px;border:none;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);padding:9px 2px 10px;margin-bottom:-1px;font-size:15px;line-height:1.4;font-weight:600;letter-spacing:.2px;cursor:pointer}
@media (hover:hover){.dsh-tg-top-tab:hover{color:var(--dsw-alias-label-primary,#1f2328)}}
.dsh-tg-top-tab[aria-selected="true"]{color:var(--dsw-alias-brand-primary,#0969da);border-bottom-color:var(--dsw-alias-brand-primary,#0969da)}
.dsh-tg-scope-inline{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 2px 10px;border-bottom:1px solid var(--dsw-alias-border-l2,#eaeef2);flex-wrap:nowrap;min-height:36px}
.dsh-tg-scope-inline-left{display:flex;align-items:center;gap:5px;flex-wrap:nowrap;flex:1 1 auto;min-width:0}
.dsh-tg-scope-inline-left>span{display:inline-flex;align-items:center;line-height:1;flex-shrink:0;white-space:nowrap}
.dsh-tg-scope-inline-right{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;flex-shrink:0;margin-left:auto}
.dsh-tg-ghost-select{height:26px;line-height:18px;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:6px;background-color:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);padding:3px 6px;margin:0;font-family:inherit;font-size:12px;vertical-align:middle;cursor:pointer;flex:0 0 auto;max-width:190px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background-color .12s ease,border-color .12s ease}
@media (hover:hover){.dsh-tg-ghost-select:hover:not(:disabled){background-color:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08));border-color:var(--dsw-alias-brand-primary,#0969da)}}
.dsh-tg-ghost-select:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:1px}
.dsh-tg-ghost-select.is-preset{font-weight:600;flex:0 1 auto;min-width:80px;overflow:hidden;text-overflow:ellipsis}
.dsh-tg-ghost-select.is-stats{max-width:320px;white-space:nowrap}
.dsh-tg-status-chip{display:inline-flex;align-items:center;gap:5px;height:22px;line-height:1;margin:0;padding:0 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#d0d7de);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));font-size:11px;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer;white-space:nowrap;flex-shrink:0}
@media (hover:hover){.dsh-tg-status-chip:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#0969da);color:var(--dsw-alias-label-primary,#1f2328)}}
.dsh-tg-status-chip:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0969da));outline-offset:1px}
.dsh-tg-status-chip.is-on{color:var(--dsw-alias-label-primary,#1f2328)}
.dsh-tg-status-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#6e7781);opacity:.55;display:inline-block;flex-shrink:0}
.dsh-tg-status-dot.is-on{background:var(--dsw-alias-state-success-primary,#1a7f37);opacity:1}
.dsh-tg-vsep{width:1px;height:14px;margin:0 3px;background:var(--dsw-alias-border-l2,#eaeef2);flex-shrink:0}
.dsh-tg-info-tip{position:relative;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;border:1px solid var(--dsw-alias-border-l1,#d0d7de);color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));font-size:11px;cursor:help;flex-shrink:0}
.dsh-tg-info-tip:hover,.dsh-tg-info-tip:focus-visible{color:var(--dsw-alias-label-primary,#1f2328);border-color:var(--dsw-alias-brand-primary,#0969da)}
.dsh-tg-info-pop{position:absolute;right:0;top:calc(100% + 6px);width:248px;padding:7px 10px;border-radius:7px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border:1px solid var(--dsw-alias-border-l1,#d0d7de);color:var(--dsw-alias-label-secondary,#57606a);font-size:11px;line-height:1.45;box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.28));opacity:0;pointer-events:none;transition:opacity .14s ease;z-index:40}
.dsh-tg-info-tip:hover .dsh-tg-info-pop,.dsh-tg-info-tip:focus-visible .dsh-tg-info-pop{opacity:1}
.dsh-tg-more-wrap{position:relative}
.dsh-tg-more-menu{position:absolute;right:0;top:calc(100% + 6px);min-width:168px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border:1px solid var(--dsw-alias-border-l1,#d0d7de);border-radius:8px;padding:4px;box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.28));z-index:40;display:flex;flex-direction:column;gap:2px}
.dsh-tg-more-item{border:none;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;text-align:left;padding:6px 10px;border-radius:5px;cursor:pointer;white-space:nowrap}
@media (hover:hover){.dsh-tg-more-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(9,105,218,.08))}}
.dsh-tg-more-item:disabled{opacity:.45;cursor:not-allowed}
.dsh-tg-float-bar{position:sticky;bottom:8px;z-index:25;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:10px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border:1px solid var(--dsw-alias-border-l1,#d0d7de);box-shadow:var(--dsw-elevation-prominent,0 10px 28px rgba(0,0,0,.35));flex-wrap:wrap}
.dsh-tg-scope-static{display:inline-flex;align-items:center;height:26px;line-height:1;padding:0 6px;border-radius:5px;color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;white-space:nowrap}
.dsh-tg-scope-value{display:inline-flex;align-items:center;gap:4px;min-width:0}
.dsh-tg-scope-hint{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-secondary,#57606a);padding:0 2px}
.dsh-tg-subnav{display:flex;flex-direction:column;gap:10px;margin:0}
.dsh-tg-subnav-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.dsh-tg-subnav-metrics{display:flex;align-items:center;justify-content:space-between;gap:6px 12px;flex-wrap:wrap;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:7px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:6px 10px;line-height:1.45;min-width:0}
.dsh-tg-subnav-metrics-line{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 6px;font-size:12.5px;color:var(--dsw-alias-label-secondary,#57606a)}
.dsh-tg-subnav-metrics-line strong,.dsh-tg-subnav-metrics-sub strong{color:var(--dsw-alias-label-primary,#1f2328);font-variant-numeric:tabular-nums}
.dsh-tg-subnav-metrics-line strong.dsh-tg-metric-saving{color:var(--dsh-tg-tone-ok,#15803d)}
.dsh-tg-subnav-metrics-sub{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 6px;font-size:11px;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));font-variant-numeric:tabular-nums}
.dsh-tg-metric-item{display:inline-flex;align-items:baseline;gap:3px;white-space:nowrap}
.dsh-tg-pill{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l1,#d0d7de);border-radius:999px;padding:1px 8px;font-size:11px;background:var(--dsw-alias-bg-layer-1,#fff);white-space:nowrap}
.dsh-tg-badge{display:inline-flex;align-items:center;border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:999px;padding:1px 7px;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary,#57606a);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));white-space:nowrap;vertical-align:middle}
.dsh-tg-badge.warn{color:var(--dsh-tg-tone-warn,#b45309);border-color:var(--dsh-tg-tone-warn,#b45309)}
.dsh-tg-pill-action{font:inherit;font-size:11px;color:inherit;cursor:pointer}
@media (hover:hover){.dsh-tg-pill-action:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#0969da)}}
.dsh-tg-pill-action:disabled{cursor:not-allowed;opacity:.6}
.dsh-tg-pill-action:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary,#0969da));outline-offset:1px}
.dsh-tg-summary-strip{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:6px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:6px 10px;font-size:12px}
.dsh-tg-summary-strip strong{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#1f2328);margin:0 3px}
.dsh-tg-linkbtn{border:none;background:transparent;color:var(--dsw-alias-brand-primary,#0969da);font-size:12px;cursor:pointer;padding:2px 4px;white-space:nowrap}
@media (hover:hover){.dsh-tg-linkbtn:hover{text-decoration:underline}}
.dsh-tg-table-wrap{overflow-x:auto;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:8px}
.dsh-tg-table{width:100%;border-collapse:collapse;font-size:12px}
.dsh-tg-table th{font-size:11px;font-weight:600;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));text-align:left;padding:5px 5px;border-bottom:1px solid var(--dsw-alias-border-l2,#eaeef2);background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));white-space:normal;line-height:1.25}
.dsh-tg-table td{padding:5px 5px;border-bottom:1px solid var(--dsw-alias-border-l2,#eaeef2);vertical-align:middle}
.dsh-tg-table tr:last-child td{border-bottom:none}
.dsh-tg-table .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.dsh-tg-compare-table{font-size:11.5px;table-layout:auto}
.dsh-tg-compare-table th,.dsh-tg-compare-table td{padding:5px 4px}
.dsh-tg-compare-table th.num{white-space:normal;line-height:1.25}
.dsh-tg-compare-table .dsh-tg-pill{font-size:10.5px;padding:1px 5px;white-space:normal;word-break:keep-all;line-height:1.25;text-align:center}
.dsh-tg-compare-table .dsh-tg-minibar{display:none}
.dsh-tg-compare-preset{display:flex;flex-wrap:wrap;align-items:center;gap:2px 5px;min-width:0}
.dsh-tg-compare-table .dsh-tg-badge{font-size:10px;padding:0 5px;margin-left:0 !important}
.dsh-tg-minibar{display:inline-block;width:28px;height:5px;border-radius:999px;background:var(--dsw-alias-border-l2,#eaeef2);overflow:hidden;vertical-align:middle;margin-right:4px}
.dsh-tg-minibar > span{display:block;height:100%;background:var(--dsw-alias-state-success-primary,#1a7f37)}
.dsh-tg-stack{display:flex;height:12px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-border-l2,#eaeef2)}
.dsh-tg-stack-seg{height:100%}
.dsh-tg-legend{display:flex;flex-wrap:wrap;gap:10px;font-size:11px;color:var(--dsw-alias-label-secondary,#57606a)}
.dsh-tg-legend span.sw{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px}
.dsh-tg-diag{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);padding-top:6px;margin-top:6px}
.dsh-tg-diag:first-of-type{border-top:none;padding-top:0;margin-top:0}
.dsh-tg-diag-meta{font-size:11px;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a))}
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
.dsh-tg-wiz-scan{display:grid;grid-template-columns:minmax(0,1fr) 52px 96px 96px;gap:6px 8px;align-items:center;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);font-size:12px}
.dsh-tg-wiz-scan:first-child{border-top:none}
.dsh-tg-wiz-scan-head{font-size:11px;color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));border-radius:6px 6px 0 0}
.dsh-tg-wiz-scan-head .dsh-tg-num{white-space:normal;line-height:1.25}
.dsh-tg-wiz-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-top:1px solid var(--dsw-alias-border-l2,#eaeef2);padding-top:10px}
.dsh-tg-wiz-save{color:var(--dsh-tg-tone-ok,#15803d);font-weight:600}
.dsh-tg-wiz-tools{display:flex;flex-wrap:wrap;gap:6px}
.dsh-tg-wiz-tool{display:inline-flex;align-items:baseline;gap:4px;border:1px solid var(--dsw-alias-border-l2,#eaeef2);border-radius:999px;background:var(--dsh-tg-surface-2,var(--dsw-alias-bg-layer-2,#f6f8fa));padding:1px 8px;font-size:11px}
.dsh-tg-wiz-tool span{color:var(--dsh-tg-label-tertiary,var(--dsw-alias-label-tertiary,#57606a));font-variant-numeric:tabular-nums}
.dsh-tg-wiz-modes{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-tg-wiz-strategy{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.dsh-tg-wiz-fixed{font-size:11px;color:var(--dsw-alias-label-secondary,#57606a)}
/* Narrow tiers, keyed off the panel width. The first tier only tightens the
   fixed columns so the preview keeps a readable run of text (it used to get
   ~122px). The second tier stacks each row and keeps every number visible:
   dropping 字符/使用率 was what left users unable to judge the budget. */
@container tg (max-width:560px){
  .dsh-tg-minibar{display:none}
  .dsh-tg-scope-inline,.dsh-tg-scope-inline-left{flex-wrap:wrap}
  .dsh-tg-scope-inline{gap:5px}
  .dsh-tg-scope-inline-left{gap:3px}
  .dsh-tg-scope-inline .dsh-tg-ghost-select:not(.is-stats){max-width:168px;font-size:11.5px;padding:3px 5px}
  .dsh-tg-scope-inline .dsh-tg-status-chip{padding:0 6px}
  .dsh-tg-toolbar{flex-wrap:wrap;overflow-x:visible}
  .dsh-tg-toolbar .dsh-tg-popover{left:0;right:auto}
  .dsh-tg-slim-row{grid-template-columns:minmax(96px,128px) minmax(0,1fr) 96px 56px 88px}
  .dsh-tg-sum-row{grid-template-columns:minmax(96px,128px) minmax(0,1fr) 86px 104px}
  .dsh-tg-tool{grid-template-columns:minmax(0,1fr) 52px 42px 62px 204px}
  .dsh-tg-tool.is-preset-only{grid-template-columns:minmax(0,1fr) 52px 42px 72px 98px}
  .dsh-tg-prefix-add{margin-left:0;width:100%}
  .dsh-tg-prefix-add .dsh-tg-input{flex:1 1 auto;width:auto}
  .dsh-tg-wiz-scan{grid-template-columns:minmax(0,1fr) 52px}
  .dsh-tg-wiz-scan > .dsh-tg-hide-narrow{display:none}
}
@container tg (max-width:480px){
  .dsh-tg-tool,.dsh-tg-slim-row,.dsh-tg-sum-row{grid-template-columns:minmax(0,1fr) auto;row-gap:5px;align-items:start}
  .dsh-tg-tool > .dsh-tg-tool-name-cell,.dsh-tg-slim-row > .dsh-tg-tool-name,.dsh-tg-sum-row > .dsh-tg-tool-name{grid-column:1 / -1}
  .dsh-tg-tool > .dsh-tg-num,.dsh-tg-slim-row > .dsh-tg-num,.dsh-tg-sum-row > .dsh-tg-num{justify-self:start;text-align:left}
  .dsh-tg-tool > .dsh-tg-tool-badges{justify-content:flex-start;flex-wrap:wrap}
  .dsh-tg-tool > .dsh-tg-tool-badges .dsh-tg-popover{left:0;right:auto}
  .dsh-tg-tool > *:last-child,.dsh-tg-slim-row > *:last-child,.dsh-tg-sum-row > *:last-child{grid-column:1 / -1;justify-self:start}
  /* A grid header cannot line up with stacked rows — it would scatter the
     labels onto alternating lines or one label per line. Collapse it into a
     single wrapping line of labels instead. */
  .dsh-tg-tool-head{display:flex;flex-wrap:wrap;gap:2px 10px;align-items:baseline}
  .dsh-tg-tool-head > .dsh-tg-col-head,.dsh-tg-tool-head > .dsh-tg-num{justify-self:auto !important;text-align:left !important}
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
        border: `1px solid color-mix(in srgb, ${tone} 32%, transparent)`,
        borderLeft: `3px solid ${tone}`,
        color: TOKEN.text,
        borderRadius: '6px',
        padding: '7px 10px',
        fontSize: '12px',
        background: `color-mix(in srgb, ${tone} 8%, ${TOKEN.bg})`,
      }),
    }

    function estimateTokens(input) {
      if (typeof input === 'string') {
        let total = 0
        for (const ch of input) {
          total += ch.codePointAt(0) <= 0x7f ? 0.3 : 0.6
        }
        return Math.round(total)
      }
      if (typeof input === 'number' && Number.isFinite(input) && input > 0) {
        return Math.round(input * 0.33)
      }
      return 0
    }

    function rowTokens(row) {
      if (typeof row?.tokens === 'number' && Number.isFinite(row.tokens)) return row.tokens
      return estimateTokens(row?.chars ?? 0)
    }

    function rowDescTokens(row) {
      if (typeof row?.descriptionTokens === 'number' && Number.isFinite(row.descriptionTokens)) return row.descriptionTokens
      if (typeof row?.description === 'string' && row.description.length > 0) return estimateTokens(row.description)
      return estimateTokens(row?.descriptionChars ?? 0)
    }

    function rowSlimSavedTokens(row) {
      if (row?.slimStatus !== 'ready') return 0
      if (typeof row?.slimSavedTokens === 'number' && Number.isFinite(row.slimSavedTokens)) return row.slimSavedTokens
      if (typeof row?.slimSavedChars === 'number' && Number.isFinite(row.slimSavedChars)) return estimateTokens(row.slimSavedChars)
      return 0
    }

    function catalogTokensOf(preset) {
      if (typeof preset?.catalog?.tokens === 'number' && Number.isFinite(preset.catalog.tokens)) return preset.catalog.tokens
      if (typeof preset?.catalog?.text === 'string' && preset.catalog.text.length > 0) return estimateTokens(preset.catalog.text)
      return estimateTokens(preset?.catalog?.chars ?? 0)
    }

    function signedTokens(value) {
      if (!Number.isFinite(value) || value === 0) return ''
      return `${value > 0 ? '+' : '-'}${formatChars(Math.abs(value))}`
    }

    function formatChars(value) {
      if (!Number.isFinite(value)) return '—'
      // 万 is a Chinese magnitude unit: 1.8e4 reads "1.8 万" in zh. English has
      // no such unit, so that entry renders "18.0k" — i.e. the translated string
      // is already in thousands, not in 万. Passing value/10000 (the 万 count)
      // therefore printed 1.8e4 as "1.80k", a ten-fold error; the formatter
      // supplies the right magnitude for whichever unit the active locale uses.
      if (Math.abs(value) >= 10000) {
        // The value crosses the boundary as thousands and as 万: zh prints the
        // 万 count, en prints the thousands count, so neither locale has to
        // re-scale a number the other one formatted.
        return t("{p0} 万", { p0: (value / 10000).toFixed(1), p1: (value / 1000).toFixed(1) })
      }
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
        if (!text) return h('p', { style: styles.hint }, t("（当前没有可预览的目录文本）"))
        return h('div', { className: 'dsh-tg-md', 'data-preview-mode': 'markdown' }, renderMarkdown(text))
      }
      return h('pre', { className: 'dsh-tg-pre' }, text || t("（当前没有可预览的目录文本）"))
    }

    function signedChars(value) {
      if (!Number.isFinite(value) || value === 0) return ''
      return `${value > 0 ? '+' : ''}${formatChars(value)}`
    }

    function formatRate(rate) {
      if (rate === null || rate === undefined) return t("无样本")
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
        subagents: subagentScopes()[preset.subagents] !== undefined ? preset.subagents : 'fork-only',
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
          'aria-label': t("关闭提示"),
          title: t("关闭提示"),
          onClick: onClose,
        }, '×'),
      )
    }

    function Segmented({ value, onChange, disabled, disabledOptions = {}, optionTitles = {}, title, ariaLabel, options = ['resident', 'deferred', 'disabled'], labels }) {
      const labelOf = labels ?? stateLabels()
      // Every group needs an accessible name; a row-level control without an
      // explicit label falls back to the option set it offers.
      const name = ariaLabel ?? title ?? options.map(state => labelOf[state]).join(' / ')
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
            labelOf[state],
          ),
        ),
      )
    }

    function hasActiveTextSelection() {
      return typeof window !== 'undefined' && typeof window.getSelection === 'function'
        && String(window.getSelection() ?? '').length > 0
    }

    const draftLanguageLabels = () => ({
      source: t("跟随原文"),
      en: 'English',
      zh: t("中文"),
    })

    function renderDraftLanguageSelect({ plan, routing, disabled, onChange, ariaLabel }) {
      const labels = draftLanguageLabels()
      const current = plan?.language === 'source' || plan?.language === 'zh' ? plan.language : 'en'
      const options = Array.isArray(plan?.languages) && plan.languages.length > 0
        ? plan.languages
        : [{ id: 'en' }, { id: 'source' }, { id: 'zh' }]
      return h('div', { className: 'dsh-tg-field-atom' },
        h('span', null, t("生成语言")),
        h('select', {
          className: 'dsh-tg-select',
          'data-draft-language': current,
          value: current,
          disabled: disabled || routing,
          'aria-label': ariaLabel ?? t("AI 生成与目录框架使用的语言"),
          title: t("选择即生效（精简描述与按需目录共用）"),
          onChange,
        },
          options.map(item => h('option', { key: item.id, value: item.id }, labels[item.id] ?? item.id)),
        ),
      )
    }

    function renderDraftModelSelect({ plan, routing, disabled, onChange, ariaLabel }) {
      const routeValue = plan?.source === 'saved'
        ? JSON.stringify({ provider: plan.provider, model: plan.model })
        : ''
      const routeGroups = plan?.options?.groups ?? []
      return h('div', { className: 'dsh-tg-field-atom' },
        h('span', null, t("起草模型")),
        h('select', {
          className: 'dsh-tg-select dsh-tg-model-select',
          value: routeValue,
          disabled: disabled || routing,
          'aria-label': ariaLabel,
          title: t("选择即生效（精简描述与按需目录共用）"),
          onChange,
        },
          h('option', { value: '' }, plan?.enabled !== true
            ? t("跟随 Profile 默认模型")
            : plan.source === 'config'
              ? t("跟随插件配置（{p0} / {p1}）", { p0: plan.provider, p1: plan.model })
              : plan.source === 'profile'
                ? t("跟随 Profile 默认（{p0} / {p1}）", { p0: plan.provider, p1: plan.model })
                : plan.source === 'auxiliary'
                  ? t("跟随 DSH 辅助模型（{p0} / {p1}）", { p0: plan.provider, p1: plan.model })
                  : t("跟随 Profile 默认模型")),
          routeGroups.map(group => h('optgroup', { key: group.id, label: group.name },
            group.models.map(model => h('option', {
              key: `${group.id}/${model.id}`,
              value: JSON.stringify({ provider: group.id, model: model.id }),
            }, t("{p0}（{p1}）", { p0: model.name, p1: group.name }))),
          )),
        ),
        routing ? h('span', { role: 'status', style: styles.dim }, t("保存中…")) : null,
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
              'aria-label': t("清除搜索"),
              title: t("清除搜索"),
              onClick: () => onChange(''),
            }, '×')
          : null,
      )
    }

    function Chips({ items, onRemove }) {
      if (items.length === 0) return h('span', { style: styles.dim }, t("暂无"))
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
                  'aria-label': t("移除 {p0}", { p0: item }),
                  className: 'dsh-tg-chip-rm',
                }, '×')
              : null,
          ),
        ),
      )
    }

    function Panel(props) {
      const close = typeof props?.close === 'function' ? props.close : undefined
      useFloatingTips()
      const [, setLocaleRev] = useState(localeRevision)
      const [state, setState] = useState({ status: 'loading' })
      const [activeId, setActiveId] = useState(undefined)
      const [drafts, setDrafts] = useState({})
      const [query, setQuery] = useState('')
      const [filter, setFilter] = useState('all')
      const [message, setMessage] = useState(undefined)
      const [dismissedSoftCapByPreset, setDismissedSoftCapByPreset] = useState({})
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
      const [presetOnlyFilter, setPresetOnlyFilter] = useState('all')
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
      const wizardRef = useRef(null)
      const wizardReturnFocusRef = useRef(false)
      const summaryActions = useRef(null)
      const alive = useRef(true)
      const dataRef = useRef(undefined)
      const loadSeq = useRef(0)

      useEffect(() => () => { alive.current = false }, [])
      useEffect(() => {
        const onLocale = rev => setLocaleRev(rev)
        localeListeners.add(onLocale)
        setLocaleRev(localeRevision)
        return () => { localeListeners.delete(onLocale) }
      }, [])
      const wizardActive = state.data !== undefined && (wizardOpen === true || (wizardOpen === undefined && state.data.config?.exists === false))
      useEffect(() => {
        if (wizardActive) {
          wizardRef.current?.focus?.()
          return
        }
        if (wizardReturnFocusRef.current) {
          wizardReturnFocusRef.current = false
          if (typeof document !== 'undefined') {
            document.getElementById('dsh-tg-more-btn')?.focus?.()
          }
        }
      }, [wizardActive])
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

      const load = useCallback(async (resetPreset, { silent = false } = {}) => {
        const seq = ++loadSeq.current
        if (!silent) {
          setState(previous => ({ ...previous, status: previous.data ? 'refreshing' : 'loading' }))
        }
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
          if (!silent) setMessage(undefined)
          return true
        } catch (error) {
          if (!alive.current || seq !== loadSeq.current) return false
          if (silent) {
            if (dataRef.current !== undefined) {
              setState(previous => (previous.status === 'refreshing' ? { status: 'ready', data: dataRef.current } : previous))
            }
            return false
          }
          const text = String(error?.message ?? error)
          if (dataRef.current !== undefined) {
            setState({ status: 'ready', data: dataRef.current })
            setMessage({ tone: 'error', text: t("刷新状态失败：{p0}", { p0: text }) })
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

      // Summary and cluster-intro drafts are edited inside the governance view
      // only. Hide their dirty marker while the preset's draft mode is not
      // governance so saving passthrough / preset-only cannot leave a star or
      // "other presets unsaved" notice with no editor to clear it. The drafts
      // stay in memory, so switching back to governance surfaces them again.
      const summaryDirtyOf = useCallback(item => {
        if (item === undefined || summaryDirtyByPreset[item.id] !== true) return false
        return (drafts[item.id] ?? draftFromPreset(item)).mode === 'governance'
      }, [drafts, summaryDirtyByPreset])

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
        setPresetOnlyFilter('all')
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
          if (ok) setMessage({ tone: 'ok', text: t("已保存，活动会话将在下一步生效。") })
        } catch (error) {
          if (!alive.current) return
          setMessage({ tone: 'error', text: t("保存失败：{p0}", { p0: String(error?.message ?? error) }) })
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
        setMessage({ tone: 'warn', text: t("已放弃当前预设的未保存策略改动与精简草稿。") })
      }, [preset])

      const rescan = useCallback(async () => {
        setBusy(true)
        setMessage(undefined)
        try {
          await request('/rescan', { method: 'POST' })
          if (!alive.current) return
          const ok = await load()
          if (ok) setMessage({ tone: 'ok', text: t("环境已重新扫描。") })
        } catch (error) {
          if (!alive.current) return
          setMessage({ tone: 'error', text: t("重扫失败：{p0}", { p0: String(error?.message ?? error) }) })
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
                ? t("当前没有可用的预设视图，未删除任何配置。")
                : t("已清理 {p0} 条失效配置。", { p0: result.removed ?? 0 }),
            })
          }
        } catch (error) {
          if (!alive.current) return
          setMessage({ tone: 'error', text: t("清理失败：{p0}", { p0: String(error?.message ?? error) }) })
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [load, preset])

      const reportSummaryDirty = useCallback(value => {
        if (preset === undefined) return
        setSummaryDirtyByPreset(previous => previous[preset.id] === value ? previous : { ...previous, [preset.id]: value })
      }, [preset?.id])

      const setPresetOnlyKeep = useCallback((name, keep) => {
        if (draft === undefined) return
        const has = draft.keep.includes(name)
        if (keep && !has) {
          updateDraft({ keep: [...draft.keep, name] })
        } else if (!keep && has) {
          updateDraft({ keep: draft.keep.filter(value => value !== name) })
        }
        setMessage(undefined)
      }, [draft, updateDraft])

      const setPresetOnlyClusterKeep = useCallback((clusterTools, keep) => {
        if (draft === undefined || preset === undefined) return
        const ownSet = new Set(preset.presetOwn ?? [])
        const prefixes = (draft.keepPrefixes ?? []).filter(prefix => typeof prefix === 'string' && prefix.length > 0)
        const nextKeep = new Set(draft.keep)
        for (const item of clusterTools) {
          if (item.reserved || item.exempt || item.stale || ownSet.has(item.name)) continue
          if (prefixes.some(prefix => item.name.startsWith(prefix))) continue
          if (keep) nextKeep.add(item.name)
          else nextKeep.delete(item.name)
        }
        updateDraft({ keep: [...nextKeep] })
        setMessage(undefined)
      }, [draft, preset, updateDraft])

      const clearExtraKeep = useCallback(() => {
        if (draft === undefined || draft.keep.length === 0) return
        updateDraft({ keep: [] })
        setMessage(undefined)
      }, [draft, updateDraft])

      const addPrefix = useCallback(value => {
        const text = String(value ?? '').trim()
        if (draft === undefined || text.length === 0) return
        if (draft.keepPrefixes.includes(text)) {
          setMessage({ tone: 'warn', text: t("前缀「{p0}」已在保留名单中。", { p0: text }) })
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
          setMessage({ tone: 'error', text: t("环境扫描失败：{p0}", { p0: String(error?.message ?? error) }) })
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
        setMessage({ tone: 'warn', text: t("已跳过初始化：未写入配置，所有预设保持直通零干预。") })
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
          if (subagentScopes()[prior?.subagents] !== undefined) next.subagents = prior.subagents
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
          if (subagentScopes()[prior?.subagents] !== undefined) entry.subagents = prior.subagents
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
          const suffix = result?.backup ? t("（原配置已自动备份，可随时回退）") : ''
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
                ? t("初始化已生效{p0}，已跳转至「按需目录」；摘要保存对新会话生效。", { p0: suffix })
                : t("初始化已生效{p0}，活动会话将于下一步应用新策略。", { p0: suffix }),
            }
            // `load` already reported the refresh error; add that the write itself landed.
            : { tone: 'warn', text: t("初始化已写入{p0}，但状态刷新失败；请点击「重试」读取最新状态。", { p0: suffix }) })
          setJumpSummary(false)
        } catch (error) {
          if (!alive.current) return
          setMessage({ tone: 'error', text: t("初始化失败：{p0}", { p0: String(error?.message ?? error) }) })
        } finally {
          if (alive.current) setInitBusy(false)
        }
      }

      if (state.status === 'loading' && data === undefined) {
        return h('div', { style: styles.root, 'data-tg-scope': '' },
          h('style', null, PANEL_CSS),
          h('p', { style: styles.hint }, t("正在读取工具治理状态…")))
      }
      if (state.status === 'error' && data === undefined) {
        return h('div', { style: styles.root, 'data-tg-scope': '' },
          h('style', null, PANEL_CSS),
          h('p', { style: styles.title }, t("工具治理")),
          h('div', { style: styles.alert(TOKEN.error), role: 'alert' }, t("无法读取状态：{p0}", { p0: state.error })),
          h('div', { style: styles.row },
            h('button', { type: 'button', className: btnClass(), onClick: () => void load() }, t("重试")),
            close ? h('button', { type: 'button', className: btnClass(), onClick: close }, t("关闭")) : null,
          ),
        )
      }

      const rows = preset?.rows ?? []
      const emptyMetrics = presetStats({ mode: 'passthrough', rows: [], presetOwn: [], keep: [], keepPrefixes: [] })
      const savedMetrics = preset === undefined ? emptyMetrics : presetStats(preset, draftFromPreset(preset))
      const activeSummaryDirty = summaryDirtyOf(preset)
      const liveMetrics = preset === undefined ? emptyMetrics : presetStats(preset, { ...draft, catalogDirty: activeSummaryDirty })
      const deferredSaved = deferredRowsOf(rows)
      const staleRows = rows.filter(row => row.stale)
      const staleCount = staleRows.length
      const inSummaryView = draft?.mode === 'governance' && subTab === 'summaries'
      // Go through the projection, not `presetOnlyBlocked()` directly: the two
      // used to disagree when a draft omitted `keep` (the raw helper reads that
      // as "keep nothing", while a server draft means "unchanged"), and the
      // stats page already counts from the projection.
      const residue = preset !== undefined && draft !== undefined
        ? presetOnlyProjection(preset, draft)
        : { total: 0, keptCount: 0, blockedCount: 0, blocked: [] }
      // Budget of the currently selected mode, used by the compact strips for
      // `preset-only` / `passthrough` before the user opens the analytics tab.
      const modeStats = preset !== undefined && draft !== undefined
        ? presetStats(preset, { ...draft, catalogDirty: activeSummaryDirty })
        : undefined

      const draftStateOf = row => effectiveState(row, draft?.tools)
      const summaryOverrides = data?.summaries?.entries ?? {}
      const policyQueryTerm = query.trim().toLowerCase()
      const policyClusterNameByTool = new Map()
      for (const cluster of preset?.tools ?? []) {
        for (const item of cluster.tools ?? []) {
          policyClusterNameByTool.set(item.name, `${cluster.name ?? ''} ${cluster.id ?? ''}`.toLowerCase())
        }
      }
      const visibleRows = rows.filter(row => {
        if (row.reserved || row.stale) return false
        if (filter === 'configured') {
          if (!row.configured && !(row.name in (draft?.tools ?? {}))) return false
        } else if (filter !== 'all' && draftStateOf(row) !== filter) return false
        if (policyQueryTerm.length > 0) {
          const clusterLabel = policyClusterNameByTool.get(row.name) ?? ''
          const summaryText = toolListSummary(row, summaryOverrides).text.toLowerCase()
          const factorySummaryText = typeof row.summary === 'string' ? row.summary.toLowerCase() : ''
          const rawDescriptionText = typeof row.description === 'string' ? row.description.replace(/\s+/gu, ' ').toLowerCase() : ''
          const slimText = typeof data?.slim?.entries?.[row.name]?.description === 'string'
            ? data.slim.entries[row.name].description.toLowerCase()
            : ''
          if (!row.name.toLowerCase().includes(policyQueryTerm)
            && !clusterLabel.includes(policyQueryTerm)
            && !summaryText.includes(policyQueryTerm)
            && !factorySummaryText.includes(policyQueryTerm)
            && !rawDescriptionText.includes(policyQueryTerm)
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
      const policyPath = data?.profile?.policyPath ?? t("未知")

      const deltaResident = liveMetrics.residentTokens - savedMetrics.residentTokens
      const deltaSaving = Math.round(liveMetrics.netSaving * 100) - Math.round(savedMetrics.netSaving * 100)

      // Cross-preset dirty state drives the 策略配置 tab dot and the scope-bar
      // pill, so a draft left on another preset is never silently forgotten.
      const anyDirty = presets.some(item => policyDirtyOf(item)
        || summaryDirtyOf(item)
        || slimDirtyOf(item))
      const otherDirty = presets.filter(item => item.id !== preset?.id
        && (policyDirtyOf(item) || summaryDirtyOf(item) || slimDirtyOf(item))).length
      // A draft left on another preset needs a one-click way back to it: the
      // scope-bar pill and the save bar both jump to that preset instead of
      // only counting it.
      const firstOtherDirty = presets.find(item => item.id !== preset?.id
        && (policyDirtyOf(item) || summaryDirtyOf(item) || slimDirtyOf(item)))

      /**
       * Switch the editor to another preset without carrying view filters over.
       *
       * Deliberately a plain function: this sits below Panel's early returns for
       * the loading and error states, so wrapping it in useCallback would add a
       * hook on the first ready render and trip React's "rendered more hooks than
       * during the previous render" error (which only shows up in the real app,
       * where the panel starts loading and then becomes ready).
       */
      /**
       * Switch the editor to another preset and reset every per-preset view
       * state in one place.
       *
       * The dropdown, the analytics "configure this preset" link and the
       * "N other presets have unsaved changes" pill used to each carry their own
       * copy of this list, and they drifted — the pill forgot `slimFilter`, so
       * jumping from a pending-only filter landed on an unexplained empty list.
       * @param presetId - preset to show.
       * @param options - `{ toConfig: true }` also returns to the policy view.
       */
      const switchPreset = (presetId, options = {}) => {
        setActiveId(presetId)
        setQuery('')
        setSlimQuery('')
        setSlimExpanded({})
        setFocusedSlimTool(undefined)
        // A preset switch starts each view on its full list, matching the
        // default open state; a narrowed filter would land the new preset on an
        // unexplained empty list.
        setSlimFilter('all')
        setFilter('all')
        setPresetOnlyFilter('all')
        setMessage(undefined)
        if (options.toConfig === true) {
          setSubTab('policy')
          setTopTab('config')
        }
      }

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
        setMessage({ tone: 'warn', text: t("已将「{p0}」的草稿改为「{p1}」；返回「策略」保存后生效。", { p0: name, p1: stateLabels()[next] ?? next }) })
      }

      const jumpToStats = presetId => {
        setStatsScope(presetId)
        setTopTab('stats')
        setMessage(undefined)
      }

      const deltaLabel = deltaResident !== 0 || deltaSaving !== 0
        ? t("（预计 {p0}{p1}% / {p2}）", { p0: deltaSaving > 0 ? '+' : '', p1: deltaSaving, p2: signedTokens(deltaResident) || '0' })
        : ''
      // A stale draft whose saved catalog is empty cannot know the catalog
      // cost the host will build, so show an honest dash instead of repeating
      // the net value.
      const catalogSavingText = metrics => metrics.catalogStale && metrics.catalogTokens === 0
        ? '—'
        : `${Math.round(metrics.withCatalogSaving * 100)}%`
      // Plan 2: full-width dedicated metric strip below the sub-tabs row so
      // long breakdown counters never wrap into a floating right-aligned stair.
      const compactSummary = h('div', {
        className: 'dsh-tg-subnav-metrics',
        role: 'status',
        'aria-label': t("当前草稿指标"),
      },
        h('span', { className: 'dsh-tg-subnav-metrics-line' },
          h('span', {
            className: 'dsh-tg-metric-item',
            title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
            'data-tg-tip': t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
            'data-tg-tip-pos': 'below left',
          },
            t("常驻"),
            h('strong', null, formatChars(liveMetrics.residentTokens)),
            h('span', { style: styles.dim }, t("（{p0} 字）", { p0: formatChars(liveMetrics.residentChars) })),
          ),
          deltaLabel !== '' ? h('span', { className: 'dsh-tg-kpi-delta' }, deltaLabel) : null,
          h('span', { className: 'dsh-tg-metric-item' }, t("· 净节省"), h('strong', { className: liveMetrics.netSaving > 0 ? 'dsh-tg-metric-saving' : undefined }, `${Math.round(liveMetrics.netSaving * 100)}%`)),
          liveMetrics.catalogTokens > 0 || liveMetrics.catalogStale
            ? h('span', {
                className: 'dsh-tg-metric-item',
                'data-tg-tip': liveMetrics.catalogStale
                  ? t("目录开销按已保存策略计，保存后更新")
                  : t("已扣除按需目录的估算 tokens"),
                'data-tg-tip-pos': 'below left',
              },
                t("· 含目录"),
                h('strong', null, catalogSavingText(liveMetrics)),
                liveMetrics.catalogStale
                  ? h('span', { className: 'dsh-tg-badge warn', 'data-tg-tip': t("目录开销按已保存策略计，保存后更新"), 'data-tg-tip-pos': 'below' }, t("待保存"))
                  : null,
              )
            : null,
        ),
        h('span', { className: 'dsh-tg-subnav-metrics-sub' },
          h('span', { className: 'dsh-tg-metric-item' },
            t("常驻"), h('strong', null, t("{p0} / {p1} 项", { p0: liveMetrics.residentCount, p1: liveMetrics.activeTotalCount })),
            liveMetrics.slimCount > 0 ? t("（含精简 {p0}）", { p0: liveMetrics.slimCount }) : null,
          ),
          liveMetrics.slimSavedTokens > 0
            ? h('span', {
                className: 'dsh-tg-metric-item',
                title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                'data-tg-tip': t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                'data-tg-tip-pos': 'below',
              }, t("· 精简省 {p0}", { p0: formatChars(liveMetrics.slimSavedTokens) }))
            : null,
          liveMetrics.catalogTokens > 0 || liveMetrics.catalogStale
            ? h('span', {
                className: 'dsh-tg-metric-item',
                'data-tg-tip': liveMetrics.catalogStale
                  ? t("目录开销按已保存策略计，保存后更新")
                  : t("按需目录文本的估算 tokens"),
                'data-tg-tip-pos': 'below',
              }, t("· 目录开销"), h('strong', null, formatChars(liveMetrics.catalogTokens)))
            : null,
          h('span', { className: 'dsh-tg-metric-item' }, t("· 按需"), h('strong', null, String(liveMetrics.deferredCount))),
          h('span', { className: 'dsh-tg-metric-item' }, t("· 禁用"), h('strong', null, String(liveMetrics.disabledCount))),
          h('span', { className: 'dsh-tg-metric-item' }, t("· 内置"), h('strong', null, String(liveMetrics.upstreamCount))),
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
              'aria-label': t("治理方式"),
              'data-gov-strategy': draft.mode,
              value: draft.mode,
              disabled: busy,
              onChange: event => setGovStrategy(event.target.value),
            },
              h('option', { value: 'governance' }, t("按需披露")),
              h('option', { value: 'preset-only' }, t("仅自带工具")),
            )
          : draft.mode === 'preset-only'
            ? h('div', { className: 'dsh-tg-scope-value' },
                h('span', {
                  className: 'dsh-tg-scope-static',
                  'data-gov-strategy': 'preset-only',
                  title: t("该预设无法枚举预设自带工具，此选择会降级为不裁剪"),
                }, t("仅自带工具")),
                h('button', {
                  type: 'button',
                  className: 'dsh-tg-linkbtn',
                  'data-gov-strategy': 'governance',
                  onClick: () => setGovStrategy('governance'),
                }, t("改为按需披露")))
            : h('span', {
                className: 'dsh-tg-scope-static',
                'data-gov-strategy': 'governance',
                title: t("PTC 预设不支持仅自带工具隔离"),
              }, t("按需披露"))

      // Subagent scope only exists inside on-demand governance.
      const subagentField = preset === undefined || preset.stalePreset || draft === undefined
        || draft.mode !== 'governance'
        ? null
        : h('select', {
            className: 'dsh-tg-ghost-select',
            'aria-label': t("子代理范围"),
            'data-subagent-scope': draft.subagents ?? 'fork-only',
            value: draft.subagents ?? 'fork-only',
            disabled: busy,
            onChange: event => updateDraft({ subagents: event.target.value }),
          },
            Object.entries(subagentScopes()).map(([value, label]) => h('option', { key: value, value }, label)),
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
                placeholder: t("搜索工具、簇名或文案…"),
                ariaLabel: t("搜索工具"),
              }),
              h('select', {
                className: 'dsh-tg-select',
                'aria-label': t("按状态筛选"),
                value: filter,
                onChange: event => setFilter(event.target.value),
              },
                Object.entries(filterLabels()).map(([value, label]) => h('option', { key: value, value }, label)),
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
              }, t("套用推荐")),
              h('button', {
                type: 'button',
                className: btnClass(),
                // Q6: mirror 套用推荐's preservation rule. Clearing the table
                // would silently drop a saved upstream 禁用 and every stale
                // entry, so those rows keep their stored state here too.
                title: t("把普通工具全部设为常驻；上游自管的屏蔽与失效配置保持原样"),
                onClick: () => {
                  const tools = {}
                  let preserved = 0
                  for (const row of rows) {
                    // Only the rows that carry a stored choice outside the
                    // four-state draft need preserving.
                    if (!row.upstream && !row.stale) continue
                    const currentState = draftStateOf(row)
                    if (currentState === 'resident') continue
                    tools[row.name] = currentState
                    preserved += 1
                  }
                  updateDraft({ mode: 'governance', tools })
                  // Q6 asks for the count afterwards: a tooltip before the click
                  // says what *will* happen, not what did.
                  setMessage({
                    tone: 'ok',
                    text: preserved > 0
                      ? t("已把普通工具全部设为常驻，并保留 {p0} 项受保护设置。", { p0: preserved })
                      : t("已把普通工具全部设为常驻。"),
                  })
                },
              }, t("全设为常驻")),
              staleCount > 0
                ? h('span', { className: 'dsh-tg-tip-wrap is-below' },
                    h('button', {
                      type: 'button',
                      className: btnClass(),
                      disabled: busy,
                      onClick: () => void cleanStale(),
                    }, t("清理失效（{p0}）", { p0: staleCount })),
                    h('span', { className: 'dsh-tg-popover', role: 'tooltip' },
                      h('span', { className: 'dsh-tg-popover-body' },
                        t("从配置中移除已卸载插件残留的失效条目：{p0}", {
                          p0: staleRows.slice(0, 8).map(row => row.name).join(', ') + (staleRows.length > 8 ? ` (+${staleRows.length - 8})` : ''),
                        })),
                    ),
                  )
                : null,
            ),
            h('div', { className: 'dsh-tg-tool dsh-tg-tool-head' },
              h('span', {
                className: 'dsh-tg-col-head',
                'data-tg-tip': t("工具名；右侧标签标注豁免 / 自管"),
                'data-tg-tip-pos': 'below',
              }, t("工具")),
              h('span', {
                className: 'dsh-tg-num dsh-tg-col-head',
                title: t("工具定义估算 tokens（英文 0.3 / 中文 0.6 tok/字）：常驻时计入首轮上下文，数值越大越占预算"),
                'data-tg-tip': t("工具定义估算 tokens（英文 0.3 / 中文 0.6 tok/字）：常驻时计入首轮上下文，数值越大越占预算"),
                'data-tg-tip-pos': 'below',
              }, t("Tokens")),
              h('span', {
                className: 'dsh-tg-num dsh-tg-col-head',
                'data-tg-tip': t("使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见或调用过该工具的会话数；悬停行内数字可看具体样本"),
                'data-tg-tip-pos': 'below',
              }, t("使用率")),
              h('span', {
                className: 'dsh-tg-col-head',
                style: { justifySelf: 'end' },
                'data-tg-tip': t("豁免：agent 自有层，不受本插件治理；自管：上游自管，由宿主按技能/状态放行"),
                'data-tg-tip-pos': 'below',
              }, t("状态")),
              h('span', {
                className: 'dsh-tg-col-head',
                style: { justifySelf: 'end' },
                'data-tg-tip': t("常驻：首轮即提供；按需：进目录，按需解锁；禁用：不下发且拒绝解锁"),
                'data-tg-tip-pos': 'below',
              }, t("加载方式")),
            ),
            h('div', { className: 'dsh-tg-cluster-list' },
              clusters.length === 0
                ? h('div', { style: { ...styles.hint, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                    h('span', null,
                      policyQueryTerm.length > 0
                        ? t("没有匹配「{p0}」的工具。", { p0: query.trim() })
                        : t("当前筛选「{p0}」下没有工具。", { p0: filterLabels()[filter] ?? filter })),
                    policyQueryTerm.length > 0 || filter !== 'all'
                      ? h('button', {
                          type: 'button',
                          className: 'dsh-tg-linkbtn',
                          onClick: () => { setFilter('all'); setQuery('') },
                        }, t("清除筛选"))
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
                    return h('div', { key: cluster.id, className: isCollapsed ? 'dsh-tg-cluster is-collapsed' : 'dsh-tg-cluster' },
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
                          h('span', { style: styles.dim }, t("{p0} 个", { p0: cluster.tools.length })),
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
                              ariaLabel: t("{p0} 工具簇策略", { p0: cluster.name }),
                            })
                          : h('span', { style: styles.dim },
                              cluster.tools.some(item => item.upstream)
                                ? t("内置自管，由宿主按技能/状态放行")
                                : t("不可配置")),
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
                        const configuredResidentMismatch = item.configuredState === 'deferred' || item.configuredState === 'disabled' || item.configuredState === 'slim'
                        const residentNotice = item.exempt
                          ? {
                              title: item.presetManaged ? t("预设自管，实际常驻") : t("自有层，实际常驻"),
                              reason: item.exemptReason || (item.presetManaged ? t("预设自管，实际常驻") : t("豁免：注册在 agent 自有层，不受本插件治理")),
                              warn: configuredResidentMismatch ? t("已保存配置对该工具不生效，当前会话实际常驻") : null,
                            }
                          : item.conflictLoader
                            ? {
                                title: t("防死锁保护，实际常驻"),
                                reason: t("同类加载器由插件保护常驻，避免折叠后自锁死"),
                                warn: configuredResidentMismatch ? t("已保存配置对该工具不生效，当前会话实际常驻") : null,
                              }
                            : null
                        const renderResidentPopover = (includeName = false) => h('span', { className: 'dsh-tg-popover', role: 'tooltip' },
                          includeName ? h('span', { className: 'dsh-tg-popover-code' }, item.name) : null,
                          h('span', { className: 'dsh-tg-popover-title' }, residentNotice.title),
                          residentNotice.reason && residentNotice.reason !== residentNotice.title
                            ? h('span', { className: 'dsh-tg-popover-body' }, residentNotice.reason)
                            : null,
                          residentNotice.warn
                            ? h('span', { className: 'dsh-tg-popover-warn' }, residentNotice.warn)
                            : null,
                        )
                        if (item.exempt) {
                          badges.push(h('span', { key: 'exempt', className: 'dsh-tg-tip-wrap' },
                            h('span', { className: 'dsh-tg-tip-trigger', tabIndex: 0, style: styles.badge(TOKEN.ok) }, item.presetManaged ? t("预设自管") : t("豁免")),
                            renderResidentPopover(),
                          ))
                        } else if (item.conflictLoader) {
                          badges.push(h('span', { key: 'conflict-loader', className: 'dsh-tg-tip-wrap' },
                            h('span', { className: 'dsh-tg-tip-trigger', tabIndex: 0, style: styles.badge(TOKEN.warn) }, t("保护")),
                            renderResidentPopover(),
                          ))
                        }
                        if (item.upstream) badges.push(h('span', { key: 'upstream', style: styles.badge(TOKEN.warn), title: t("自管：上游自管，由宿主按技能/状态放行，不受本插件按需折叠治理") }, t("自管")))
                        const slimEligibleRow = item.stale !== true && item.slimEligible === true
                        const slimReady = slimEligibleRow && item.slimStatus === 'ready'
                        const slimPending = current === 'slim' && slimEligibleRow && item.slimStatus !== 'ready'
                        if (slimPending) {
                          badges.push(h('button', {
                            key: 'slim-pending',
                            type: 'button',
                            style: { ...styles.badge(TOKEN.warn), background: 'transparent', cursor: 'pointer' },
                            title: t("点击前往「精简描述」为该工具填写或 AI 起草文案"),
                            onClick: () => openPendingSlim(item.name),
                          }, t("待补文案 →")))
                        }
                        const slimDisableTitle = item.stale === true
                          ? t("失效工具不可精简")
                          : item.slimEligible !== true
                            ? (item.slimIneligibleReason === 'dynamic-description'
                                ? t("该工具的描述由运行期动态生成，无法安全精简，暂不支持精简常驻")
                                : t("该工具不可精简"))
                            : item.slimStatus === 'stale'
                              ? t("原文已变更（哈希失配）：可先选中，保存前需在「精简描述」重新保存")
                              : !slimReady
                                ? t("暂无精简文案：可先选中，保存前统一在「精简描述」手动输入或 AI 起草")
                                : undefined
                        const recommendMin = data?.slim?.recommendMinDesc ?? 600
                        const showRecommendSlim = current === 'resident'
                          && item.slimEligible === true
                          && item.slimStatus === 'missing'
                          && (item.descriptionChars ?? 0) >= recommendMin
                        const effectiveChars = current === 'slim' && slimReady && typeof item.slimSavedChars === 'number'
                          ? Math.max(0, item.chars - item.slimSavedChars)
                          : item.chars
                        const baseTok = rowTokens(item)
                        const savedTok = current === 'slim' && slimReady ? rowSlimSavedTokens(item) : 0
                        const effectiveTok = Math.max(0, baseTok - savedTok)
                        const slimTokDelta = savedTok >= 0
                          ? t("省约 {p0} tok", { p0: formatChars(savedTok) })
                          : t("增约 {p0} tok", { p0: formatChars(Math.abs(savedTok)) })
                        const descInfo = toolListSummary(item, summaryOverrides)
                        const descTip = toolDescriptionTip(item, descInfo)
                        return h('div', { key: item.name, className: 'dsh-tg-tool' },
                          h('div', { className: 'dsh-tg-tool-name-cell' },
                            h('div', { className: 'dsh-tg-tool-name-row' },
                              residentNotice
                                ? h('span', { className: 'dsh-tg-tip-wrap is-name is-left' },
                                    h('span', { className: 'dsh-tg-tool-name dsh-tg-tip-trigger', tabIndex: 0 }, item.name),
                                    renderResidentPopover(true),
                                  )
                                : h('span', { className: 'dsh-tg-tool-name', title: item.name }, item.name),
                              item.slimStatus === 'stale'
                                ? h('span', { style: { ...styles.dim, color: TOKEN.warn, marginLeft: '6px' }, title: t("上游原描述已变更，已回退原版") }, t("精简已陈旧"))
                                : showRecommendSlim
                                  ? h('span', { style: { ...styles.dim, marginLeft: '6px' }, title: t("顶层描述约 {p0} tok（{p1} 字，≥ {p2}），可前往「精简描述」优化", { p0: formatChars(rowDescTokens(item)), p1: item.descriptionChars, p2: recommendMin }) }, t("可精简"))
                                  : null,
                            ),
                            descInfo.text.length > 0
                              ? h('span', {
                                  className: 'dsh-tg-tool-desc',
                                  'data-tg-tip': descTip,
                                  tabIndex: 0,
                                }, descInfo.text)
                              : null,
                          ),
                          h('span', {
                            className: 'dsh-tg-num',
                            style: { cursor: 'help' },
                            title: current === 'slim' && slimReady && savedTok !== 0
                              ? t("精简后约 {p0} tok（原约 {p1} tok，{p2}；字符数 {p3} / 原 {p4}）", { p0: formatChars(effectiveTok), p1: formatChars(baseTok), p2: slimTokDelta, p3: formatChars(effectiveChars), p4: formatChars(item.chars) })
                              : t("工具定义约 {p0} tok（{p1} 字符；常驻时计入首轮上下文，按英文 0.3 / 中文 0.6 tok/字估算）", { p0: formatChars(effectiveTok), p1: formatChars(item.chars) }),
                            'data-tg-tip': current === 'slim' && slimReady && savedTok !== 0
                              ? t("精简后约 {p0} tok（原约 {p1} tok，{p2}；字符数 {p3} / 原 {p4}）", { p0: formatChars(effectiveTok), p1: formatChars(baseTok), p2: slimTokDelta, p3: formatChars(effectiveChars), p4: formatChars(item.chars) })
                              : t("工具定义约 {p0} tok（{p1} 字符；常驻时计入首轮上下文，按英文 0.3 / 中文 0.6 tok/字估算）", { p0: formatChars(effectiveTok), p1: formatChars(item.chars) }),
                            'aria-label': t("工具定义估算 {p0} tokens", { p0: formatChars(effectiveTok) }),
                          }, formatChars(effectiveTok)),
                          h('span', {
                            className: 'dsh-tg-num',
                            style: { cursor: 'help' },
                            'data-tg-tip': item.rate === null || item.rate === undefined
                              ? t("使用率：采样窗口内该工具未出现过，暂无可比数据")
                              : t("使用率：{p0}（{p1} 个会话调用过 / {p2} 个会话可见或调用过）", { p0: formatRate(item.rate), p1: item.callSessions ?? '?', p2: item.visibleSessions ?? '?' }),
                            'aria-label': t("使用率 {p0}", { p0: formatRate(item.rate) }),
                          }, formatRate(item.rate)),
                          h('div', { className: 'dsh-tg-tool-badges' }, badges),
                          item.reserved
                            ? h('span', { style: { ...styles.dim, justifySelf: 'end' } }, t("保留项"))
                            : (item.exempt || item.conflictLoader)
                              ? h(Segmented, {
                                  value: 'resident',
                                  onChange: () => {},
                                  disabled: true,
                                  title: item.conflictLoader
                                    ? t("同类加载器由插件保护常驻，避免折叠后自锁死")
                                    : (item.exemptReason || (item.presetManaged ? t("预设自管，实际常驻") : t("豁免：注册在 agent 自有层，不受本插件治理"))),
                                  ariaLabel: t("{p0} 策略（{p1}，不可修改）", { p0: item.name, p1: item.conflictLoader ? t('保护常驻') : (item.presetManaged ? t('预设自管') : t('豁免')) }),
                                })
                              : item.upstream
                                ? h(Segmented, {
                                    value: current === 'disabled' ? 'disabled' : 'resident',
                                    options: ['resident', 'disabled'],
                                    labels: { resident: t("内置"), disabled: t("禁用") },
                                    onChange: next => setToolState(item.name, next),
                                    ariaLabel: t("{p0} 策略（内置自管）", { p0: item.name }),
                                  })
                                : h(Segmented, {
                                    value: current,
                                    options: ['resident', 'slim', 'deferred', 'disabled'],
                                    disabledOptions: { slim: !slimEligibleRow },
                                    optionTitles: slimDisableTitle ? { slim: slimDisableTitle } : {},
                                    onChange: next => setToolState(item.name, next),
                                    ariaLabel: t("{p0} 策略", { p0: item.name }),
                                  }),
                        )
                      }),
                    )
                  }),
            ),
            h('p', { style: styles.hint }, t("目录仅列工具名与简介，会话内固定不变以保缓存；「内置自管」工具由宿主按需放行，不写入目录。")),
          )
        : null

      const slimEntries = data?.slim?.entries ?? {}
      const slimMaxLength = data?.slim?.maxLength ?? 400
      const slimMinLength = data?.slim?.minLength ?? 80
      const slimMaxAllowed = data?.slim?.maxAllowedLength ?? 1200
      const slimRecommendMin = data?.slim?.recommendMinDesc ?? 600
      const slimSelectedRows = rows.filter(row => !row.stale && row.slimEligible === true && draftStateOf(row) === 'slim')
      // Tab numbers share one basis with the list they open on (全部 = every
      // tool currently set to Slim in the policy draft).
      const slimReadyCount = slimSelectedRows.filter(row => row.slimStatus === 'ready').length
      const slimStaleCount = slimSelectedRows.filter(row => row.slimStatus === 'stale').length
      const slimQueryTerm = slimQuery.trim().toLowerCase()
      const slimVisibleRows = slimSelectedRows.filter(row => {
        if (slimExpanded[row.name] === true) return true
        if (slimFilter === 'pending' && !pendingSlimSet.has(row.name)) return false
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
        if (leftovers.length > 0) out.push({ id: 'other', name: t("其他工具"), tools: leftovers })
        return out
      })()

      const saveSlimMaxLength = async nextCap => {
        const parsed = Math.round(Number(nextCap))
        if (!Number.isFinite(parsed) || parsed < slimMinLength || parsed > slimMaxAllowed) {
          setMessage({ tone: 'error', text: t("单条上限须为 {p0}–{p1} 之间的整数", { p0: slimMinLength, p1: slimMaxAllowed }) })
          return
        }
        setSlimBusy(true)
        try {
          await request('/slim-descriptions', { method: 'PUT', body: JSON.stringify({ maxLength: parsed }) })
          if (!alive.current) return
          setSlimLimitInput('')
          const ok = await load()
          if (alive.current && ok) setMessage({ tone: 'ok', text: t("精简描述单条上限已更新为 {p0} 字符", { p0: parsed }) })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("更新上限失败：{p0}", { p0: error?.message ?? error }) })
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
            setMessage({ tone: 'error', text: t("{p0} 长度为 {p1} 字符，超过上限 {p2}", { p0: row.name, p1: len, p2: slimMaxLength }) })
            return
          }
          entries[row.name] = text
        }
        const savedNames = Object.keys(entries)
        if (savedNames.length === 0) {
          setMessage({ tone: 'error', text: t("没有可保存的非空精简描述") })
          return
        }
        if (alsoCommitPolicy && missingNames.length > 0) {
          setMessage({ tone: 'error', text: t("以下待精简工具尚未填写文案：{p0}", { p0: missingNames.join('、') }) })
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
              if (alive.current) setMessage({ tone: 'error', text: t("已保存 {p0} 条精简文案，但策略保存失败：{p1}", { p0: savedNames.length, p1: policyError?.message ?? policyError }) })
              return
            }
            if (!alive.current) return
            const ok = await load(preset.id)
            if (!alive.current) return
            setSubTab('policy')
            setFocusedSlimTool(undefined)
            if (ok) setMessage({ tone: 'ok', text: t("已批量保存 {p0} 条精简文案并生效策略，活动会话将在下一步生效。", { p0: savedNames.length }) })
            return
          }
          const ok = await load()
          if (alive.current && ok) {
            setMessage({
              tone: 'ok',
              text: savedNames.length === 1
                ? t("已保存「{p0}」精简描述，可在工具列表保存「精简」策略", { p0: savedNames[0] })
                : t("已批量保存 {p0} 条精简描述", { p0: savedNames.length }),
            })
          }
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("保存精简描述失败：{p0}", { p0: error?.message ?? error }) })
        } finally {
          if (alive.current) setSlimBusy(false)
        }
      }

      const saveSlimEntry = async (toolName, rawText) => {
        const text = String(rawText ?? '').trim()
        if (text.length === 0) {
          setMessage({ tone: 'error', text: t("精简描述不能为空；如需删除请点击「清空」") })
          return
        }
        const len = Array.from(text).length
        if (len > slimMaxLength) {
          setMessage({ tone: 'error', text: t("{p0} 长度为 {p1} 字符，超过上限 {p2}", { p0: toolName, p1: len, p2: slimMaxLength }) })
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
          if (alive.current && ok) setMessage({ tone: 'ok', text: t("已保存「{p0}」精简描述，可在工具列表保存「精简」策略", { p0: toolName }) })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("保存精简描述失败：{p0}", { p0: error?.message ?? error }) })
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
          if (alive.current && ok) setMessage({ tone: 'ok', text: t("已清空「{p0}」精简描述", { p0: toolName }) })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("清空精简描述失败：{p0}", { p0: error?.message ?? error }) })
        } finally {
          if (alive.current) setSlimBusy(false)
        }
      }

      const draftSlimTools = async names => {
        if (!Array.isArray(names) || names.length === 0) return
        setSlimBusy(true)
        setSlimProgress(t("起草中 0/{p0}…", { p0: names.length }))
        let totalCount = 0
        let overLimitCount = 0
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
            for (const text of Object.values(nextDrafts)) {
              if (typeof text === 'string' && Array.from(text).length > slimMaxLength) overLimitCount += 1
            }
            if (chunkCount > 0) {
              setSlimDrafts(previous => ({ ...previous, ...nextDrafts }))
            }
            setSlimProgress(t("起草中 {p0}/{p1}…", { p0: Math.min(offset + chunk.length, names.length), p1: names.length }))
          }
          if (alive.current) {
            setMessage({
              tone: overLimitCount > 0 ? 'warn' : 'ok',
              text: totalCount > 0
                ? (overLimitCount > 0
                    ? t("已为 {p0} 个工具生成候选精简文案（其中 {p1} 项仍超上限，已标红待微调）", { p0: totalCount, p1: overLimitCount })
                    : t("已为 {p0} 个工具生成候选精简文案，核对后点击「保存全部文案」或「保存文案并生效策略」", { p0: totalCount }))
                : t("未生成候选文案"),
            })
          }
        } catch (error) {
          if (alive.current) {
            const partial = totalCount > 0 ? t("（前 {p0} 项已填入草稿）", { p0: totalCount }) : ''
            setMessage({ tone: 'error', text: t("AI 起草精简描述失败{p0}：{p1}", { p0: partial, p1: error?.message ?? error }) })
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
              ? t("起草模型已重置为「{p0}」。", { p0: fallback })
              : t("起草模型已改为 {p0} / {p1}。", { p0: reply?.route?.provider ?? draftPlan.provider, p1: reply?.route?.model ?? draftPlan.model }),
          })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("保存起草模型失败：{p0}", { p0: String(error?.message ?? error) }) })
        } finally {
          if (alive.current) setDraftRouting(false)
        }
      }

      const chooseSlimDraftLanguage = async event => {
        const nextLang = event.target.value
        if (nextLang === (draftPlan?.language ?? 'en')) return
        setDraftRouting(true)
        setMessage(undefined)
        try {
          const reply = await request('/draft-language', { method: 'PUT', body: JSON.stringify({ language: nextLang }) })
          if (!alive.current) return
          setDraftPlan(previous => ({ ...previous, ...(reply?.draft ?? { language: nextLang }) }))
          const labels = draftLanguageLabels()
          setMessage({
            tone: 'ok',
            text: t("生成语言已改为「{p0}」。已存或出厂文案需重新起草才会切换语言，新会话目录将自动应用。", { p0: labels[nextLang] ?? nextLang }),
          })
          await load(undefined, { silent: true })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("保存生成语言失败：{p0}", { p0: String(error?.message ?? error) }) })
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
            placeholder: t("搜索工具、簇名或文案…"),
            ariaLabel: t("搜索精简描述工具"),
          }),
          h('select', {
            className: 'dsh-tg-select',
            'aria-label': t("按精简状态筛选"),
            value: slimFilter,
            onChange: event => {
              setSlimFilter(event.target.value)
              setFocusedSlimTool(undefined)
              setSlimExpanded({})
            },
          },
            h('option', { value: 'pending' }, t("待补齐（{p0}）", { p0: pendingSlimRows.length })),
            h('option', { value: 'ready' }, t("{p0}（{p1}）", { p0: slimFilterLabels().ready, p1: slimReadyCount })),
            h('option', { value: 'stale' }, t("{p0}（{p1}）", { p0: slimFilterLabels().stale, p1: slimStaleCount })),
            h('option', { value: 'all' }, t("全部（{p0}）", { p0: slimSelectedRows.length })),
          ),
          h('button', {
            type: 'button',
            className: btnClass(),
            disabled: slimBusy || draftRouting || slimDraftableRows.length === 0,
            // A disabled button with no explanation reads as a bug; name the
            // exact reason it cannot be used right now.
            title: slimBusy
              ? t("正在起草，请等待本批返回")
              : draftRouting
                ? t("正在切换起草模型，切换完成后即可起草")
                : slimDraftableRows.length === 0
                  ? t("当前筛选下没有需要起草的工具（已有文案的无需重写）")
                  : t("为当前筛选下 {p0} 个尚无文案的工具起草精简描述", { p0: slimDraftableRows.length }),
            onClick: () => void draftSlimTools(slimDraftableRows.map(r => r.name)),
          }, slimBusy && slimProgress ? slimProgress : t("批量 AI 起草（{p0}）", { p0: slimDraftableRows.length })),
          h('button', {
            type: 'button',
            className: btnClass(slimSavableVisibleRows.length > 0 ? 'primary' : undefined),
            // Drafting must not silently block an unrelated action: only the
            // batch-draft button depends on a settled model route.
            disabled: slimBusy || slimSavableVisibleRows.length === 0,
            title: slimSavableVisibleRows.length === 0
              ? t("当前筛选下没有可保存的文案（改动需与已保存内容不同）")
              : t("保存当前可见的 {p0} 条未保存精简文案；与起草模型是否就绪无关", { p0: slimSavableVisibleRows.length }),
            onClick: () => void saveSlimEntries(slimSavableVisibleRows),
          }, t("保存全部（{p0}）", { p0: slimSavableVisibleRows.length })),
        ),
        h('div', { className: 'dsh-tg-config-strip' },
          h('div', { className: 'dsh-tg-config-row' },
            h('div', { className: 'dsh-tg-field-atom' },
              h('span', null, t("单条上限")),
              h('div', { className: 'dsh-tg-seg', role: 'group', 'aria-label': t("精简上限预设") },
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
                style: { width: '58px' },
                type: 'number',
                min: slimMinLength,
                max: slimMaxAllowed,
                step: 20,
                'aria-label': t("精简描述单条上限"),
                value: slimLimitInput !== '' ? slimLimitInput : String(slimMaxLength),
                disabled: slimBusy,
                onChange: event => setSlimLimitInput(event.target.value),
              }),
              h('button', {
                type: 'button',
                className: btnClass(),
                disabled: slimBusy,
                onClick: () => void saveSlimMaxLength(slimLimitInput !== '' ? slimLimitInput : slimMaxLength),
              }, t("应用上限")),
            ),
          ),
          h('div', { className: 'dsh-tg-config-row' },
            renderDraftModelSelect({
              plan: draftPlan,
              routing: draftRouting,
              disabled: slimBusy || busy || summaryBusy,
              ariaLabel: t("精简描述起草使用的模型"),
              onChange: event => void chooseSlimDraftRoute(event),
            }),
            renderDraftLanguageSelect({
              plan: draftPlan,
              routing: draftRouting,
              disabled: slimBusy || busy || summaryBusy,
              onChange: event => void chooseSlimDraftLanguage(event),
            }),
            slimVisibleRows.length > 0
              ? h('div', { className: 'dsh-tg-field-atom' },
                  h('button', {
                    type: 'button',
                    className: 'dsh-tg-linkbtn',
                    onClick: toggleExpandAllSlim,
                  }, anySlimExpanded ? t("全部收起") : t("全部展开")),
                )
              : null,
          ),
        ),
        pendingSlimRows.length > 0
          ? h('div', { style: { ...styles.alert(TOKEN.warn), display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } },
              h('span', null, t("策略草稿中有 {p0} 个工具已选「精简」但尚缺有效文案，补齐后可一次性保存生效。", { p0: pendingSlimRows.length })),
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
                    }, t("仅看待补齐（{p0}）", { p0: pendingSlimRows.length }))
                  : null,
                h('button', {
                  type: 'button',
                  className: btnClass('primary'),
                  disabled: busy || slimBusy || !pendingSlimAllValid,
                  title: pendingSlimAllValid ? t("一次性保存所有待补精简文案并提交当前策略") : t("请先为全部待补齐工具填写或起草合法长度的精简文案"),
                  onClick: () => void saveSlimEntries(pendingSlimRows, { alsoCommitPolicy: true }),
                }, t("保存文案并生效策略")),
              ),
            )
          : null,
        h('div', { className: 'dsh-tg-slim-row dsh-tg-tool-head' },
          h('span', { className: 'dsh-tg-col-head' }, t("工具")),
          h('span', { className: 'dsh-tg-col-head', title: t("精简描述预览（点击行展开编辑）") }, t("精简描述预览")),
          h('span', {
            className: 'dsh-tg-num dsh-tg-col-head',
            title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
            'data-tg-tip': t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
            'data-tg-tip-pos': 'below',
          }, t("Tokens / 节省")),
          h('span', { className: 'dsh-tg-col-head', style: { justifySelf: 'end' } }, t("状态")),
          h('span', { className: 'dsh-tg-col-head', style: { justifySelf: 'end' } }, t("操作")),
        ),
        h('div', { className: 'dsh-tg-cluster-list' },
          slimClusters.length === 0
            ? h('div', { style: { ...styles.hint, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                h('span', null, slimSelectedRows.length === 0
                  ? t("当前策略草稿中尚未选择「精简」工具；可在「工具列表」中将常驻长描述工具切为「精简」后在此编写或 AI 起草。")
                  : slimQueryTerm.length > 0
                    ? t("没有匹配「{p0}」的精简工具。", { p0: slimQuery.trim() })
                    : slimFilter === 'pending'
                      ? t("当前策略草稿中没有待补文案的「精简」工具（筛选：{p0}，{p1} 项）。", { p0: slimFilterLabels().pending, p1: pendingSlimRows.length })
                      : t("当前筛选「{p0}」下没有工具。", { p0: slimFilterLabels()[slimFilter] ?? slimFilter })),
                slimSelectedRows.length === 0
                  ? h('button', {
                      type: 'button',
                      className: 'dsh-tg-linkbtn',
                      onClick: () => setSubTab('policy'),
                    }, t("前往工具列表 →"))
                  : (slimQueryTerm.length > 0 || slimFilter !== 'all'
                      ? h('button', {
                          type: 'button',
                          className: 'dsh-tg-linkbtn',
                          onClick: () => { setSlimFilter('all'); setSlimQuery('') },
                        }, t("清除筛选"))
                      : null),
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
                      h('span', { style: styles.dim }, t("{p0} 个", { p0: cluster.tools.length })),
                    ),
                  ),
                  isCollapsed ? null : cluster.tools.map(row => {
                    const savedText = Object.hasOwn(slimEntries, row.name) ? (slimEntries[row.name]?.description ?? '') : ''
                    const val = Object.hasOwn(slimDrafts, row.name) ? slimDrafts[row.name] : savedText
                    const trimmedVal = String(val).trim()
                    const len = Array.from(trimmedVal).length
                    const over = len > slimMaxLength
                    const origChars = row.descriptionChars ?? 0
                    const origTok = rowDescTokens(row)
                    const slimTok = len > 0 ? estimateTokens(trimmedVal) : 0
                    const savedTok = origTok - slimTok
                    const negTok = origTok > 0 && len > 0 && savedTok < 0
                    const savedPct = origTok > 0 && len > 0 ? Math.round((Math.abs(savedTok) / origTok) * 100) : 0
                    const isFocused = focusedSlimTool === row.name
                    const isPending = pendingSlimSet.has(row.name)
                    const expanded = isSlimRowExpanded(row.name)
                    const statusBadge = row.slimStatus === 'ready'
                      ? h('span', { style: styles.badge(TOKEN.ok), title: t("已就绪") }, t("已就绪"))
                      : row.slimStatus === 'stale'
                        ? h('span', { style: styles.badge(TOKEN.warn), title: t("原文已变更") }, t("原文已变更"))
                        : h('span', { style: styles.badge(TOKEN.muted), title: t("待编写") }, t("待编写"))
                    const slimNumTitle = len > 0
                      ? (negTok
                          ? `${t("精简后约 {p0} tok（{p1} 字）；原顶层描述约 {p2} tok（{p3} 字）", { p0: formatChars(slimTok), p1: len, p2: formatChars(origTok), p3: origChars })} · ${t("字数变短但估算 tokens 反增（中文密度高于英文），建议改用更精炼的英文或进一步压缩")}`
                          : t("精简后约 {p0} tok（{p1} 字）；原顶层描述约 {p2} tok（{p3} 字）", { p0: formatChars(slimTok), p1: len, p2: formatChars(origTok), p3: origChars }))
                      : t("原顶层描述约 {p0} tok（{p1} 字）", { p0: formatChars(origTok), p1: origChars })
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
                          isPending ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: t("策略草稿待精简") }) : null,
                        ),
                        h('span', {
                          className: `dsh-tg-preview-line${trimmedVal.length === 0 ? ' is-empty' : ''}`,
                          title: trimmedVal.length > 0 ? val : t("暂无精简文案，点击展开编写或 AI 起草"),
                        }, trimmedVal.length > 0 ? val : t("暂无精简文案，点击展开编写或 AI 起草…")),
                        h('span', {
                          className: 'dsh-tg-num',
                          style: over ? { color: TOKEN.error } : (negTok ? { color: TOKEN.warn } : undefined),
                          title: slimNumTitle,
                          'data-tg-tip': slimNumTitle,
                        }, len > 0
                          ? t("{p0}{p1}", {
                              p0: formatChars(slimTok),
                              p1: origTok > 0
                                ? (negTok ? t(' · 增{p0}%', { p0: savedPct }) : t(' · 省{p0}%', { p0: savedPct }))
                                : '',
                            })
                          : t("原 {p0}", { p0: formatChars(origTok) })),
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
                          }, t("AI 起草")),
                          h('button', {
                            type: 'button',
                            className: btnClass(),
                            style: { padding: '2px 7px', fontSize: '11px' },
                            'aria-label': t("{p0} {p1} 精简描述", { p0: expanded ? t('收起') : t('编辑'), p1: row.name }),
                            'aria-expanded': expanded,
                            onClick: () => toggleSlimRow(row.name),
                          }, expanded ? t("收起") : t("编辑")),
                        ),
                      ),
                      expanded
                        ? h('div', { className: 'dsh-tg-inline-editor' },
                            h('div', { style: styles.spread },
                              h('span', {
                                style: styles.dim,
                                title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                                'data-tg-tip': t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                                'data-tg-tip-pos': 'left',
                              }, t("原顶层描述 {p0}（{p1} 字 · 上限 {p2} 字符）", { p0: formatChars(origTok), p1: origChars, p2: slimMaxLength })),
                              h('span', {
                                style: { ...styles.dim, color: over ? TOKEN.error : (negTok ? TOKEN.warn : TOKEN.muted) },
                                title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                                'data-tg-tip': t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                              },
                                t("{p0} / {p1} 字符", { p0: len, p1: slimMaxLength })
                                + (origTok > 0 && len > 0
                                  ? (negTok
                                      ? t("· {p0}（增 {p1}%，未省 token）", { p0: formatChars(slimTok), p1: savedPct })
                                      : t("· {p0}（省 {p1}%）", { p0: formatChars(slimTok), p1: savedPct }))
                                  : ''),
                              ),
                            ),
                            h('textarea', {
                              className: 'dsh-tg-textarea',
                              rows: 3,
                              'aria-label': t("{p0} 精简描述", { p0: row.name }),
                              placeholder: t("手动输入或点击「AI 起草」生成精简描述（上限 {p0} 字符）…", { p0: slimMaxLength }),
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
                                  }, t("清空"))
                                : null,
                              h('button', {
                                type: 'button',
                                className: btnClass('primary'),
                                disabled: slimBusy || len === 0 || over,
                                onClick: () => void saveSlimEntry(row.name, val),
                              }, t("保存文案")),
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
              t("当前展示已保存的 {p0} 项；「工具列表」改动保存后同步。", { p0: deferredSaved.length }))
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
          onSaved: opts => load(undefined, opts),
        }),
      )

      // Compact B inline scope bar: preset + governance status toggle chip +
      // inline ghost selects for strategy & subagent scope + hover info tooltip.
      const isGovOn = draft !== undefined && draft.mode !== 'passthrough'
      const primaryHint = preset === undefined
        ? t("没有可用的预设。")
        : preset.stalePreset
          ? t("该预设已不在当前注册表中，其策略不参与任何裁剪。")
          : subagentField !== null
            ? (subagentHints()[draft.subagents ?? 'fork-only'] ?? subagentHints()['fork-only'])
            : modeHints()[draft.mode]
      const ptcNotice = preset !== undefined && !preset.stalePreset && isGovOn && !presetCanIsolate(preset)
        ? (draft.mode === 'preset-only'
            ? t("PTC 预设不支持预设隔离，当前选择会降级为不裁剪")
            : t("PTC 预设不支持仅自带工具隔离"))
        : ''
      const modeToggleChip = preset !== undefined && !preset.stalePreset
        ? h('button', {
            type: 'button',
            className: `dsh-tg-status-chip${isGovOn ? ' is-on' : ''}`,
            'aria-label': t("切换工具治理"),
            'aria-pressed': isGovOn,
            'data-top-mode': isGovOn ? 'on' : 'off',
            disabled: busy,
            title: isGovOn ? t("点击关闭工具治理") : t("点击开启工具治理"),
            onClick: () => setTopMode(!isGovOn),
          },
            h('span', { className: `dsh-tg-status-dot${isGovOn ? ' is-on' : ''}`, 'aria-hidden': true }),
            h('span', null, isGovOn ? topModeLabels().governance : topModeLabels().passthrough),
          )
        : null

      const scopeBar = h('div', { className: 'dsh-tg-scope-inline', 'data-scope-layout': 'compact-b' },
        h('div', { className: 'dsh-tg-scope-inline-left' },
          h('span', { style: styles.dim }, t("预设")),
          h('select', {
            className: 'dsh-tg-ghost-select is-preset',
            value: preset?.id ?? '',
            'aria-label': t("选择要配置的 Agent 预设"),
            // Switching while a summary save/draft is in flight would mix the
            // old preset's progress into the new tab; the studio is remounted
            // on switch, so block the switch instead of losing that work.
            disabled: summaryBusy || slimBusy || busy,
            title: (summaryBusy || slimBusy || busy) ? t("保存或起草进行中，完成后可切换预设") : undefined,
            onChange: event => switchPreset(event.target.value),
          },
            presets.map(item => {
            const itemDirty = policyDirtyOf(item) || summaryDirtyOf(item) || slimDirtyOf(item)
              const itemDraft = drafts[item.id] ?? draftFromPreset(item)
              return h('option', { key: item.id, value: item.id },
                `${presetLabel(item)}`
                + t("{p0}{p1}{p2}", { p0: item.broken ? t('（损坏）') : '', p1: item.stalePreset ? t('（已失效）') : '', p2: itemDirty ? ' *' : '' }))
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
                  ? t("切换到留有未保存草稿的预设")
                  : t("切换到「{p0}」处理未保存草稿", { p0: presetLabel(firstOtherDirty) }),
                onClick: () => {
                  if (firstOtherDirty !== undefined) switchPreset(firstOtherDirty.id)
                },
              },
                h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true }),
                t("另有 {p0} 个预设未保存", { p0: otherDirty }),
                firstOtherDirty === undefined ? null : h('span', { 'aria-hidden': true }, ' →'),
              )
            : null,
          h('span', {
            className: 'dsh-tg-info-tip',
            tabIndex: 0,
            role: 'note',
            'aria-label': ptcNotice ? t("{p0}（{p1}）", { p0: primaryHint, p1: ptcNotice }) : primaryHint,
          },
            'i',
            h('span', {
              className: 'dsh-tg-info-pop',
              ...(subagentField !== null ? { 'data-subagent-hint': draft.subagents ?? 'fork-only' } : {}),
            }, ptcNotice ? t("{p0}（{p1}）", { p0: primaryHint, p1: ptcNotice }) : primaryHint),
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
        const dirtyOf = item => policyDirtyOf(item) || summaryDirtyOf(item)
        const statsOf = item => presetStats(item, { ...draftOf(item), catalogDirty: summaryDirtyOf(item) })

        // The analytics view now wears the policy view's skeleton: one
        // `dsh-tg-tabpanel` holding a `scope-inline` bar, a `subnav` carrying the
        // metric strip (no sub-tab row — analytics has nothing to switch
        // between) and a `pane` for the charts and tables. The KPI card grid is
        // gone; every number it carried now sits in the strip with its own
        // tooltip, so no figure or explanation is lost.
        const tipProps = (text, pos) => ({
          title: text,
          'data-tg-tip': text,
          ...(pos === undefined ? {} : { 'data-tg-tip-pos': pos }),
        })
        const metricItem = (label, value, props = undefined) => h('span', { className: 'dsh-tg-metric-item', ...(props ?? {}) },
          label,
          h('strong', null, value),
        )

        // One bar per view, so the scope row, the strip and the pane line up
        // with the policy view row for row.
        const statsScopeBar = hint => h('div', { className: 'dsh-tg-scope-inline', 'data-scope-layout': 'compact-b' },
          h('div', { className: 'dsh-tg-scope-inline-left' },
            h('span', { style: styles.dim }, t("分析对象")),
            h('select', {
              className: 'dsh-tg-ghost-select is-preset is-stats',
              value: scope,
              'aria-label': t("选择统计分析的 Agent 预设"),
              onChange: event => setStatsScope(event.target.value),
            },
              h('option', { value: 'all' }, t("全部预设对比（{p0}）", { p0: active.length })),
              active.map(item => h('option', { key: item.id, value: item.id },
                `${presetLabel(item)} · ${modeLabels()[draftOf(item).mode] ?? draftOf(item).mode}${dirtyOf(item) ? ' *' : ''}`)),
            ),
          ),
          h('div', { className: 'dsh-tg-scope-inline-right' },
            scope === 'all'
              ? null
              : h('button', {
                  type: 'button',
                  className: btnClass(),
                  onClick: () => switchPreset(scope, { toConfig: true }),
                }, t("配置该预设 →")),
            h('span', {
              className: 'dsh-tg-info-tip',
              tabIndex: 0,
              role: 'note',
              'aria-label': hint,
            },
              'i',
              h('span', { className: 'dsh-tg-info-pop' }, hint),
            ),
          ),
        )

        // The strip is the whole metric block: a primary line and a secondary
        // line, both built from the same `dsh-tg-metric-item` atoms the policy
        // view uses.
        const statsMetrics = (primary, secondary) => h('div', { className: 'dsh-tg-subnav' },
          h('div', {
            className: 'dsh-tg-subnav-metrics',
            role: 'status',
            'aria-label': t("统计指标"),
          },
            h('span', { className: 'dsh-tg-subnav-metrics-line' }, primary),
            h('span', { className: 'dsh-tg-subnav-metrics-sub' }, secondary),
          ),
        )

        const allView = () => {
          const items = active.map(item => ({ preset: item, stats: statsOf(item), dirty: dirtyOf(item) }))
          const best = items.slice().sort((a, b) => b.stats.withCatalogSaving - a.stats.withCatalogSaving)[0]
          const hasCatalog = items.some(entry => entry.stats.catalogTokens > 0 || entry.stats.catalogStale)
          const cropped = items.filter(entry => entry.stats.mode !== 'passthrough').length
          return h(React.Fragment, null,
            statsScopeBar(t("「净节省」只按工具定义计；「含目录」再扣除按需披露静态目录自身开销（英文 0.3 / 中文 0.6 tok/字，仅供参考）；直通模式预设也可点「分析」查看其潜在可折叠的大工具。")),
            statsMetrics(
              [
                metricItem(t("活跃预设"), String(active.length)),
                metricItem(t("· 已启用裁剪"), `${cropped} / ${active.length}`),
              ],
              [
                h('span', { className: 'dsh-tg-metric-item' },
                  hasCatalog ? t("最高含目录节省") : t("最高净节省"),
                  h('strong', { className: 'dsh-tg-metric-saving' }, best === undefined ? '—' : catalogSavingText(best.stats)),
                  best === undefined ? null : h('span', { style: styles.dim }, t("（{p0}）", { p0: presetLabel(best.preset) })),
                  best?.stats.catalogStale
                    ? h('span', { className: 'dsh-tg-badge warn', 'data-tg-tip': t("目录开销按已保存策略计，保存后更新"), 'data-tg-tip-pos': 'below' }, t("待保存"))
                    : null,
                ),
              ],
            ),
            h('div', { className: 'dsh-tg-pane', style: { display: 'flex' } },
              items.length === 0
                ? h('p', { style: styles.hint }, t("没有活跃的预设。"))
                : h('div', { className: 'dsh-tg-table-wrap' },
                  h('table', { className: 'dsh-tg-table dsh-tg-compare-table' },
                    h('thead', null, h('tr', null,
                      h('th', { scope: 'col' }, t("Agent 预设")),
                      h('th', { scope: 'col' }, t("模式")),
                      h('th', { scope: 'col', className: 'num' }, t("常驻工具数")),
                      h('th', { scope: 'col', className: 'num', title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考") }, t("常驻 Tokens")),
                      h('th', { scope: 'col', className: 'num', title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考") }, t("目录开销")),
                      h('th', { scope: 'col', className: 'num', title: t("净节省 / 含目录：净节省只按工具定义计，含目录再扣除按需目录开销") }, t("节省")),
                      h('th', { scope: 'col', className: 'num' }, t("操作")),
                    )),
                    h('tbody', null, items.map(entry => {
                      const pct = Math.round(entry.stats.netSaving * 100)
                      const pctWithCatalog = Math.round(entry.stats.withCatalogSaving * 100)
                      const catalogPctText = entry.stats.catalogStale && entry.stats.catalogTokens === 0
                        ? '—'
                        : `${pctWithCatalog}%`
                      return h('tr', { key: entry.preset.id },
                        h('td', null,
                          h('div', { className: 'dsh-tg-compare-preset' },
                            h('strong', null, presetLabel(entry.preset)),
                            entry.preset.broken === true
                              ? h('span', {
                                  className: 'dsh-tg-badge warn',
                                  title: t("该预设的注册记录损坏，宿主不会加载它；下面的数字仅按保存的配置推算"),
                                }, t("损坏"))
                              : null,
                            entry.preset.recommendPassthrough === true && entry.preset.broken !== true
                              ? h('span', {
                                  className: 'dsh-tg-badge',
                                  title: t("与其它插件存在工具定义冲突，推荐保持直通"),
                                }, t("建议直通"))
                              : null,
                            entry.dirty ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: t("含未保存草稿") }) : null)),
                        h('td', null, h('span', { className: 'dsh-tg-pill' }, modeLabels()[entry.stats.mode] ?? entry.stats.mode)),
                        h('td', { className: 'num' }, `${entry.stats.residentCount} / ${entry.stats.activeTotalCount}`),
                        h('td', {
                          className: 'num',
                          title: t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(entry.stats.residentChars) }),
                        }, formatChars(entry.stats.residentTokens)),
                        h('td', {
                          className: 'num',
                          title: entry.stats.catalogChars > 0
                            ? t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(entry.stats.catalogChars) })
                            : undefined,
                        }, entry.stats.catalogTokens > 0 ? formatChars(entry.stats.catalogTokens) : '—'),
                        h('td', {
                          className: 'num',
                          title: entry.stats.catalogTokens > 0 || entry.stats.catalogStale
                            ? t("净节省 / 含目录：净节省只按工具定义计，含目录再扣除按需目录开销")
                            : t("净节省只按工具定义计"),
                        },
                          h('span', { className: 'dsh-tg-minibar' },
                            h('span', { style: { width: `${Math.max(0, Math.min(100, pct))}%` } })),
                          entry.stats.catalogTokens > 0 || entry.stats.catalogStale ? `${pct}% / ${catalogPctText}` : `${pct}%`,
                          entry.stats.catalogStale
                            ? h('span', { className: 'dsh-tg-badge warn', 'data-tg-tip': t("目录开销按已保存策略计，保存后更新"), 'data-tg-tip-pos': 'below' }, t("待保存"))
                            : null),
                        h('td', { className: 'num' },
                          h('button', {
                            type: 'button',
                            className: 'dsh-tg-linkbtn',
                            'aria-label': t("分析 {p0}", { p0: presetLabel(entry.preset) }),
                            onClick: () => setStatsScope(entry.preset.id),
                          }, t("分析"))),
                      )
                    })),
                  ),
                ),
            ),
          )
        }

        const singleView = () => {
          const target = active.find(item => item.id === scope)
          if (target === undefined) return h('p', { style: styles.hint }, t("该预设已失效，无法统计。"))
          const targetDraft = draftOf(target)
          const stats = statsOf(target)
          const mode = stats.mode
          // `preset-only` rows carry a `blocked` flag computed by the same
          // helper the counters use, so a row badged 「禁用」 is a row the KPI
          // charged to `disabledChars` — no third copy of the keep rules.
          const projection = mode === 'preset-only' ? presetOnlyProjection(target, targetDraft) : undefined
          const rows = projection !== undefined
            ? projection.rows
            : (target.rows ?? []).filter(row => !row.stale)
          const stateOf = row => {
            if (mode === 'passthrough') return row.upstream ? 'upstream' : 'resident'
            if (mode === 'preset-only') {
              if (row.blocked) return 'disabled'
              // `blocked` already excludes reserved/own-layer rows, so this
              // order is what keeps a protected *upstream* row on the band the
              // counters gave it: `presetStats` books every unblocked upstream
              // row to `upstreamChars`, whether or not it is also exempt.
              return row.upstream ? 'upstream' : 'resident'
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
            const info = clusterOf.get(row.name) ?? { id: 'other', name: t("其他") }
            const entry = clusterMap.get(info.id)
              ?? { id: info.id, name: info.name, count: 0, total: 0, resident: 0, totalChars: 0, residentChars: 0, rateSum: 0, rateCount: 0 }
            const tok = rowTokens(row)
            const st = stateOf(row)
            entry.count += 1
            entry.total += tok
            entry.totalChars += row.chars
            if (st === 'resident' || st === 'slim') {
              const savedTok = st === 'slim' && row.slimStatus === 'ready' ? rowSlimSavedTokens(row) : 0
              const savedCh = st === 'slim' && row.slimStatus === 'ready' && typeof row.slimSavedChars === 'number' ? Math.max(0, row.slimSavedChars) : 0
              entry.resident += Math.max(0, tok - savedTok)
              entry.residentChars += Math.max(0, row.chars - savedCh)
            }
            if (typeof row.rate === 'number') {
              entry.rateSum += row.rate
              entry.rateCount += 1
            }
            clusterMap.set(info.id, entry)
          }
          const clusterRows = [...clusterMap.values()].sort((a, b) => b.total - a.total)

          // Two denominators are on purpose, and both are labelled: the stacked
          // bar shows the whole sampled budget (governed + upstream-managed,
          // and its slices sum to exactly that); the catalog charge covers the
          // governed part only and charges the catalog cost on top.
          const totalRaw = stats.budgetTokens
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
              .sort((a, b) => rowTokens(b) - rowTokens(a))
              .slice(0, 4)
          const frequent = mode === 'governance'
            ? rows.filter(row => !row.reserved && !row.exempt && !row.upstream
                && stateOf(row) === 'deferred'
                && typeof row.rate === 'number' && row.rate >= 0.4)
              .slice(0, 3)
            : []

          const diagnostics = h('div', { style: styles.card },
            h('strong', { style: { fontSize: '12px' } }, t("优化诊断建议")),
            mode === 'preset-only'
              ? h('p', { style: styles.hint }, t("该模式只保留预设自带工具与白名单，没有可调的工具状态；如需精细裁剪，可切到「治理」模式。"))
              : null,
            heavy.length === 0 && frequent.length === 0 && mode !== 'preset-only'
              ? h('p', { style: styles.hint }, t("当前未检出明显的大体积低频常驻项或高频折叠项。"))
              : null,
            heavy.map(row => h('div', { key: `heavy-${row.name}`, className: 'dsh-tg-diag' },
              h('div', null,
                h('strong', { style: { fontSize: '12px' } }, row.name),
                h('div', { className: 'dsh-tg-diag-meta', title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考") }, t("定义 {p0}（{p1} 字符）· 使用率仅 {p2} · 当前常驻", { p0: formatChars(rowTokens(row)), p1: formatChars(row.chars), p2: formatRate(row.rate) }))),
              mode === 'governance'
                ? h('button', { type: 'button', className: btnClass(), onClick: () => patchDraftTool(target.id, row.name, 'deferred') }, t("切为按需"))
                : h('button', {
                    type: 'button',
                    className: btnClass(),
                    onClick: () => patchDraft(target.id, { mode: 'governance' }),
                  }, t("开启治理模式")),
            )),
            frequent.map(row => h('div', { key: `freq-${row.name}`, className: 'dsh-tg-diag' },
              h('div', null,
                h('strong', { style: { fontSize: '12px' } }, row.name),
                h('div', { className: 'dsh-tg-diag-meta' }, t("使用率高达 {p0} · 当前按需（可能增加解锁轮次）", { p0: formatRate(row.rate) }))),
              h('button', { type: 'button', className: btnClass(), onClick: () => patchDraftTool(target.id, row.name, 'resident') }, t("切为常驻")),
            )),
          )

          const top = [...rows].sort((a, b) => rowTokens(b) - rowTokens(a)).slice(0, 10)
          const badgeOf = row => {
            const state = stateOf(row)
            if (state === 'upstream') return t("内置自管")
            return stateLabels()[state] ?? state
          }

          // The catalog note used to trail the stacked bar as a loose
          // paragraph; it now lives in the scope bar's info bubble, where the
          // policy view keeps its own caveats.
          const catalogHint = mode === 'governance'
            ? t("按需目录的 {p0}（{p1} 字符）作为额外开销已从「含目录」中扣除；该数值按已保存的目录文本计，保存策略后随新的按需集合更新。", { p0: formatChars(stats.catalogTokens), p1: formatChars(stats.catalogChars) })
            : t("该模式不生成按需目录，目录开销为零。")

          return h(React.Fragment, null,
            statsScopeBar(catalogHint),
            statsMetrics(
              [
                metricItem(t("常驻"), formatChars(stats.residentTokens),
                  tipProps(t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(stats.residentChars) }), 'below left')),
                h('span', { style: styles.dim }, t("（{p0} 字）", { p0: formatChars(stats.residentChars) })),
                metricItem(t("· 净节省"), `${Math.round(stats.netSaving * 100)}%`,
                  tipProps(t("分母为可治理估算 tokens（常驻 + 已省 + 按需 + 禁用），不含内置自管——那部分本插件无法裁剪"), 'below')),
                stats.catalogTokens > 0 || stats.catalogStale
                  ? h('span', { className: 'dsh-tg-metric-item' },
                      t("· 含目录"),
                      h('strong', null, catalogSavingText(stats)),
                      stats.catalogStale
                        ? h('span', { className: 'dsh-tg-badge warn', 'data-tg-tip': t("目录开销按已保存策略计，保存后更新"), 'data-tg-tip-pos': 'below' }, t("待保存"))
                        : null,
                    )
                  : null,
              ],
              [
                metricItem(t("常驻"), t("{p0} / {p1} 项", { p0: stats.residentCount, p1: stats.activeTotalCount })),
                metricItem(t("· 目录开销"), stats.catalogTokens > 0 ? formatChars(stats.catalogTokens) : '0',
                  tipProps(stats.catalogChars > 0
                    ? t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(stats.catalogChars) })
                    : t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"), 'below')),
                metricItem(t("· 内置自管"), t("{p0} 项 {p1}", { p0: stats.upstreamCount, p1: formatChars(stats.upstreamTokens) }),
                  tipProps(t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(stats.upstreamChars) }), 'below')),
              ],
            ),
            h('div', { className: 'dsh-tg-pane', style: { display: 'flex' } },
              dirtyOf(target)
                ? h('div', { style: styles.alert(TOKEN.warn) }, t("当前图表基于「策略」中的未保存草稿实时计算；返回策略页可保存或撤销。"))
                : null,
              h('div', { style: styles.card },
              h('strong', {
                style: { fontSize: '12px', alignSelf: 'flex-start' },
                title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                'data-tg-tip': t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                'data-tg-tip-pos': 'below left',
              },
                t("Token 预算构成（全量 {p0} = 可治理 {p1} + 内置自管 {p2}）", { p0: formatChars(totalRaw), p1: formatChars(stats.totalTokens), p2: formatChars(stats.upstreamTokens) })),
              h('div', {
                className: 'dsh-tg-stack',
                role: 'img',
                'aria-label': t("常驻、精简省下、按需折叠、禁用与内置自管占比条"),
              },
                seg(stats.residentTokens, TOKEN.brand, t("常驻 {p0}", { p0: formatChars(stats.residentTokens) })),
                seg(stats.slimSavedTokens, TOKEN.ok, t("精简省下 {p0}", { p0: formatChars(stats.slimSavedTokens) })),
                seg(stats.deferredTokens, TOKEN.okFill, t("按需折叠 {p0}", { p0: formatChars(stats.deferredTokens) })),
                seg(stats.disabledTokens, TOKEN.sub, t("禁用 {p0}", { p0: formatChars(stats.disabledTokens) })),
                seg(stats.upstreamTokens, TOKEN.warnFill, t("内置自管 {p0}", { p0: formatChars(stats.upstreamTokens) })),
              ),
              h('div', { className: 'dsh-tg-legend' },
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.brand } }), t("常驻 {p0}", { p0: formatChars(stats.residentTokens) })),
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.ok } }), t("精简省下 {p0}", { p0: formatChars(stats.slimSavedTokens) })),
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.okFill } }), t("按需已折叠 {p0}", { p0: formatChars(stats.deferredTokens) })),
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.sub } }), t("禁用 {p0}", { p0: formatChars(stats.disabledTokens) })),
                h('span', null, h('span', { className: 'sw', style: { background: TOKEN.warnFill } }), t("内置自管 {p0}", { p0: formatChars(stats.upstreamTokens) })),
              ),
              ),
              diagnostics,
              h('div', { className: 'dsh-tg-table-wrap' },
              h('table', { className: 'dsh-tg-table' },
                h('thead', null, h('tr', null,
                  h('th', { scope: 'col' }, t("按工具簇分布")),
                  h('th', { scope: 'col', className: 'num' }, t("工具数")),
                  h('th', { scope: 'col', className: 'num', title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考") }, t("总 Tokens")),
                  h('th', { scope: 'col', className: 'num', title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考") }, t("常驻 Tokens")),
                  h('th', {
                    scope: 'col',
                    className: 'num',
                    'data-tg-tip': t("均使用率 = 该工具簇内各工具使用率的算术平均值；单个工具的使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见或调用过该工具的会话数"),
                    'data-tg-tip-pos': 'below',
                  }, t("均使用率")),
                )),
                h('tbody', null, clusterRows.map(entry => h('tr', { key: entry.id },
                  h('td', null, entry.name),
                  h('td', { className: 'num' }, String(entry.count)),
                  h('td', { className: 'num', title: t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(entry.totalChars) }) }, formatChars(entry.total)),
                  h('td', { className: 'num', title: t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(entry.residentChars) }) }, formatChars(entry.resident)),
                  h('td', {
                    className: 'num',
                    'data-tg-tip': t("均使用率 = 该工具簇内各工具使用率的算术平均值；单个工具的使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见或调用过该工具的会话数"),
                  }, formatRate(entry.rateCount > 0 ? entry.rateSum / entry.rateCount : null)),
                ))),
              ),
              ),
              h('div', { className: 'dsh-tg-table-wrap' },
              h('table', { className: 'dsh-tg-table' },
                h('thead', null, h('tr', null,
                  h('th', { scope: 'col' }, t("Top 10 最占 Tokens 工具")),
                  h('th', { scope: 'col', className: 'num', title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考") }, t("Tokens")),
                  h('th', {
                    scope: 'col',
                    className: 'num',
                    'data-tg-tip': t("使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见或调用过该工具的会话数；悬停行内数字可看具体样本"),
                    'data-tg-tip-pos': 'below',
                  }, t("使用率")),
                  h('th', { scope: 'col', className: 'num' }, t("当前态")),
                )),
                h('tbody', null, top.map(row => h('tr', { key: row.name },
                  h('td', null, h('span', { style: { fontFamily: 'monospace', fontSize: '12px' } }, row.name)),
                  h('td', { className: 'num', title: t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(row.chars) }) }, formatChars(rowTokens(row))),
                  h('td', {
                    className: 'num',
                    'data-tg-tip': row.rate === null || row.rate === undefined
                      ? t("使用率：采样窗口内该工具未出现过，暂无可比数据")
                      : t("使用率：{p0}（{p1} 个会话调用过 / {p2} 个会话可见或调用过）", { p0: formatRate(row.rate), p1: row.callSessions ?? '?', p2: row.visibleSessions ?? '?' }),
                  }, formatRate(row.rate)),
                  h('td', { className: 'num' }, h('span', { className: 'dsh-tg-pill' }, badgeOf(row))),
                ))),
              ),
              ),
            ),
          )
        }

        return scope === 'all' ? allView() : singleView()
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
        const statsOf = item => presetStats(item, {
          ...draftOfItem(item),
          catalogDirty: summaryDirtyByPreset[item.id] === true,
        })
        const catalogTailOf = stats => {
          if (stats.catalogTokens <= 0 && !stats.catalogStale) return ''
          const value = stats.catalogStale && stats.catalogTokens === 0
            ? t(" · 含目录 {p0}", { p0: '—' })
            : t(" · 含目录 {p0}%", { p0: Math.round(stats.withCatalogSaving * 100) })
          return value + (stats.catalogStale ? t("（待保存）") : '')
        }
        let before = 0
        let saved = 0
        let catalogCost = 0
        let governed = 0
        let hasGovernance = false
        let hasStaleCatalog = false
        for (const item of initTargets) {
          const stats = statsOf(item)
          const itemDraft = draftOfItem(item)
          before += stats.totalTokens
          if (itemDraft.mode === 'governance') {
            hasGovernance = true
            governed += 1
            saved += stats.deferredTokens + stats.disabledTokens + stats.slimSavedTokens
            catalogCost += stats.catalogTokens
            if (stats.catalogStale) hasStaleCatalog = true
          } else if (itemDraft.mode === 'preset-only') {
            governed += 1
            saved += stats.disabledTokens
          }
        }
        const savedNet = Math.max(0, saved - catalogCost)
        const pct = before > 0 ? Math.round((savedNet / before) * 100) : 0

        let body
        if (wizardStep === 1) {
          if (!scanned) {
            body = h('div', { className: 'dsh-tg-wiz-card' },
              h('strong', null, t("当前状态：未初始化（零干预）")),
              h('ul', { style: { margin: 0, paddingLeft: '18px', color: TOKEN.sub, fontSize: '12px', lineHeight: 1.7 } },
                h('li', null, t("尚未保存任何治理配置；启动时未扫描历史会话，也未预热预设视图。")),
                h('li', null, t("所有预设当前保持「直通」：不裁剪工具、不注入按需加载器、不输出目录段。")),
                h('li', null, t("先做一次环境盘点，看清各预设的工具占用，再决定启用范围。")),
              ),
              h('div', { style: styles.row },
                h('button', {
                  type: 'button',
                  className: btnClass('primary'),
                  disabled: initBusy,
                  onClick: () => void initScan(),
                }, initBusy ? t("正在扫描环境与会话日志…") : t("开始环境扫描")),
                h('span', { style: styles.dim }, t("只读扫描，不改动任何配置或会话")),
              ),
            )
          } else {
            const scanRows = presets.map(item => {
              const rows = (item.rows ?? []).filter(row => !row.stale)
              const chars = rows.reduce((sum, row) => sum + (row.chars ?? 0), 0)
              const toks = rows.reduce((sum, row) => sum + rowTokens(row), 0)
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
                    upstream > 0 ? h('span', { style: styles.badge(TOKEN.warn) }, t("上游 {p0}", { p0: upstream })) : null,
                    exempt > 0 ? h('span', { style: styles.badge(TOKEN.ok) }, t("豁免 {p0}", { p0: exempt })) : null,
                  ),
                  h('div', { style: styles.dim }, item.id),
                ),
                h('span', { className: 'dsh-tg-num' }, t("{p0} 项", { p0: rows.length })),
                h('span', { className: 'dsh-tg-num', title: t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(chars) }) }, formatChars(toks)),
                h('span', { className: 'dsh-tg-num dsh-tg-hide-narrow', title: t("采样会话中可见该预设工具的会话里，调用过任一工具的平均比例") }, coverage),
              )
            })
            body = h(React.Fragment, null,
              (data?.scan?.sessions ?? 0) === 0
                ? h('div', { style: styles.alert(TOKEN.warn) }, t("暂无历史会话日志（0 个采样会话）。向导将按工具定义字符体积给出保守推荐，不影响后续启用。"))
                : null,
              h('div', { className: 'dsh-tg-summary-strip' },
                h('span', null, t("已盘点"), h('strong', null, String(presets.length)), t("个预设 · 历史采样"), h('strong', null, String(data?.scan?.sessions ?? 0)), t("个会话")),
                h('button', {
                  type: 'button',
                  className: 'dsh-tg-linkbtn',
                  disabled: initBusy,
                  onClick: () => void initScan(),
                }, initBusy ? t("重扫中…") : t("重新扫描")),
              ),
              h('div', { className: 'dsh-tg-wiz-card', style: { padding: 0, gap: 0, overflow: 'hidden' } },
                h('div', { className: 'dsh-tg-wiz-scan dsh-tg-wiz-scan-head' },
                  h('span', null, t("Agent 预设")),
                  h('span', { className: 'dsh-tg-num' }, t("工具数")),
                  h('span', { className: 'dsh-tg-num', title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考") }, t("首轮 Tokens")),
                  h('span', { className: 'dsh-tg-num dsh-tg-hide-narrow' }, t("命中覆盖")),
                ),
                scanRows,
              ),
            )
          }
        } else if (wizardStep === 2) {
          const cards = initTargets.map(item => {
            const itemDraft = draftOfItem(item)
            const stats = statsOf(item)
            const savingPct = stats.totalTokens > 0 ? Math.round(stats.netSaving * 100) : 0
            const catalogTail = catalogTailOf(stats)
            const previewRows = (item.rows ?? [])
              .filter(row => !row.stale && !row.upstream && itemDraft.tools?.[row.name] === 'deferred')
              .sort((left, right) => rowTokens(right) - rowTokens(left))
            const preview = itemDraft.mode === 'governance' && previewRows.length > 0
              ? h('details', { className: 'dsh-tg-details' },
                  h('summary', null, t("展开预览将按需折叠的工具（共 {p0} 项）", { p0: previewRows.length })),
                  h('div', { className: 'dsh-tg-wiz-tools', style: { marginTop: '6px' } },
                    previewRows.slice(0, 8).map(row =>
                      h('span', { key: row.name, className: 'dsh-tg-wiz-tool', title: t("{p0} 字符 · 按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考", { p0: formatChars(row.chars ?? 0) }) }, row.name, h('span', null, formatChars(rowTokens(row)))))),
                )
              : null
            const blockedCount = presetOnlyProjection(item, itemDraft).blockedCount
            // 「屏蔽其余全局工具」只在真有可屏蔽项时成立；否则那句话与净节省 0% 会互相打架。
            const presetOnlyTail = blockedCount > 0
              ? t("屏蔽其余 {p0} 项全局工具 · 净节省 {p1}%", { p0: blockedCount, p1: savingPct })
              : t("其余全局工具均由内置自管，本层无需屏蔽")
            const detail = itemDraft.mode === 'governance'
              ? t("预计常驻 {p0} · 按需 {p1} 项 · 净节省 {p2}%", { p0: formatChars(stats.residentTokens), p1: previewRows.length, p2: savingPct }) + catalogTail
              : itemDraft.mode === 'preset-only'
                ? t("仅保留预设自带 {p0} · {p1}", { p0: (item.presetOwn ?? []).join('、') || t('（无）'), p1: presetOnlyTail })
                : t("保持直通（零干预，不裁剪、不注入装载器）")
            const canIsolate = presetCanIsolate(item)
            const isGov = itemDraft.mode !== 'passthrough'
            const topMode = h('div', {
              className: 'dsh-tg-seg',
              role: 'group',
              'aria-label': t("{p0} 是否启用工具治理", { p0: presetLabel(item) }),
            },
              [false, true].map(enabled => h('button', {
                key: enabled ? 'on' : 'off',
                type: 'button',
                'data-wiz-top': `${item.id}:${enabled ? 'on' : 'off'}`,
                'aria-pressed': enabled ? isGov : !isGov,
                disabled: initBusy,
                className: 'dsh-tg-seg-btn',
                onClick: () => setWizardTop(item, enabled),
              }, enabled ? topModeLabels().governance : topModeLabels().passthrough)))
            const strategy = !isGov
              ? null
              : canIsolate
                ? h('div', { className: 'dsh-tg-wiz-strategy' },
                    h('span', { style: styles.dim }, t("治理方式")),
                    h('div', {
                      className: 'dsh-tg-seg',
                      role: 'group',
                      'aria-label': t("{p0} 治理方式", { p0: presetLabel(item) }),
                    },
                      ['governance', 'preset-only'].map(mode => h('button', {
                        key: mode,
                        type: 'button',
                        'data-wiz-strat': `${item.id}:${mode}`,
                        'aria-pressed': itemDraft.mode === mode,
                        disabled: initBusy,
                        className: 'dsh-tg-seg-btn',
                        onClick: () => setWizardStrategy(item, mode),
                      }, mode === 'governance' ? t("按需披露") : t("仅自带工具")))))
                : h('span', { className: 'dsh-tg-wiz-fixed' }, t("治理方式：按需披露（PTC 预设不支持预设隔离）"))
            return h('div', { key: item.id, className: 'dsh-tg-wiz-card' },
              h('div', { className: 'dsh-tg-wiz-head' },
                h('div', { style: styles.row },
                  h('span', { style: { fontWeight: 600 } }, presetLabel(item)),
                  h('span', { style: styles.badge(itemDraft.mode === 'passthrough' ? TOKEN.muted : TOKEN.ok) },
                    t("推荐：{p0}", { p0: modeLabels()[RECOMMENDED_MODES[item.id] ?? 'passthrough'] })),
                ),
                h('div', { className: 'dsh-tg-wiz-modes' }, topMode, strategy),
              ),
              h('div', { style: styles.hint }, detail),
              preview,
            )
          })
          body = h(React.Fragment, null,
            reentry
              ? h('div', { style: styles.alert(TOKEN.brand) }, t("已按当前保存策略预填；取消不会改动现有配置。需要恢复出厂保守建议时点「套用保守推荐」。"))
              : null,
            h('div', { className: 'dsh-tg-summary-strip' },
              h('span', null,
                t("已启用治理"), h('strong', null, `${governed} / ${initTargets.length}`), t("个预设 · 预计首轮节省"),
                h('strong', {
                  className: 'dsh-tg-wiz-save',
                  title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考")
                    + (hasStaleCatalog ? t("目录开销按已保存策略计，保存后更新") : ''),
                }, t("{p0}%（-{p1}）", { p0: pct, p1: formatChars(savedNet) }) + (hasStaleCatalog ? t("（待保存）") : ''))),
              h('div', { style: styles.row },
                h('button', { type: 'button', className: 'dsh-tg-linkbtn', disabled: initBusy, onClick: applyRecommendations }, t("套用保守推荐")),
                h('button', { type: 'button', className: 'dsh-tg-linkbtn', disabled: initBusy, onClick: allPassthrough }, t("全部设为直通")),
              ),
            ),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, cards),
          )
        } else {
          const confirmRows = initTargets.map(item => {
            const itemDraft = draftOfItem(item)
            const stats = statsOf(item)
            const catalogTail = catalogTailOf(stats)
            const effect = itemDraft.mode === 'passthrough'
              ? t("零干预（不写裁剪项）")
              : t("预计常驻 {p0} · 净节省 {p1}%", { p0: formatChars(stats.residentTokens), p1: Math.round(stats.netSaving * 100) }) + catalogTail
            return h('tr', { key: item.id },
              h('td', null, h('strong', null, presetLabel(item)), h('span', { style: { ...styles.dim, marginLeft: '6px' } }, item.id)),
              h('td', null, h('span', { className: 'dsh-tg-pill' }, modeLabels()[itemDraft.mode])),
              h('td', null, effect),
            )
          })
          const summarySection = hasGovernance
            ? h('div', { className: 'dsh-tg-wiz-note' },
                h('div', { style: styles.spread },
                  h('strong', null, t("按需目录衔接（零等待生效）")),
                  h('span', { style: styles.badge(TOKEN.ok) }, t("内置出厂表 + 规则截断"))),
                h('div', { style: styles.hint },
                  t("已选「治理」的预设将立即使用内置出厂摘要与确定性边界截断生成静态目录，不在向导内调用模型，避免耗时或缺少模型凭据阻塞初始化。")),
                h('label', { style: { ...styles.row, gap: '6px', cursor: 'pointer' } },
                  h('input', {
                    type: 'checkbox',
                    checked: jumpSummary,
                    onChange: event => setJumpSummary(event.target.checked),
                  }),
                  h('span', null, t("启用后自动跳转至「按需目录」页，便于顺手用模型润色摘要")),
                ),
              )
            : h('div', { style: styles.alert(TOKEN.brand) },
                t("当前所有预设均保持直通；确认后将写入空策略，标记已完成初始化并保持零干预。"))
          body = h(React.Fragment, null,
            h('div', { className: 'dsh-tg-table-wrap' },
              h('table', { className: 'dsh-tg-table' },
                h('thead', null, h('tr', null,
                  h('th', { scope: 'col' }, t("Agent 预设")),
                  h('th', { scope: 'col' }, t("目标模式")),
                  h('th', { scope: 'col' }, t("预计效果")),
                )),
                h('tbody', null, confirmRows),
              ),
            ),
            summarySection,
            h('details', { className: 'dsh-tg-details' },
              h('summary', null, t("查看将要原子写入的配置预览{p0}", { p0: reentry ? t('（写前自动备份旧配置）') : '' })),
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
            }, t("取消并返回"))
          : h('button', {
              type: 'button',
              className: 'dsh-tg-linkbtn',
              disabled: initBusy,
              onClick: () => void skipWizard(),
            }, t("跳过，直接进入高级配置"))

        const stepPill = (number, label, done) => h('button', {
          type: 'button',
          className: 'dsh-tg-wiz-step',
          'aria-current': wizardStep === number ? 'step' : undefined,
          'data-done': done ? 'true' : undefined,
          disabled: initBusy || (number > 1 && !scanned),
          onClick: () => setWizardStep(number),
        }, h('span', { 'aria-hidden': true }, done ? '✓' : String(number)), h('span', null, label))

        return h('div', {
          ref: wizardRef,
          tabIndex: -1,
          style: { ...styles.root, outline: 'none' },
          'data-tg-scope': '',
          // The wizard takes over the settings pane, so it announces itself as a
          // labelled, modal dialog instead of an unmarked stack of cards. A
          // modal that cannot be dismissed by keyboard is a keyboard trap, so
          // Escape follows the same path as "cancel and go back".
          role: 'dialog',
          'aria-modal': true,
          'aria-labelledby': 'dsh-tg-wiz-title',
          onKeyDown: event => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            event.stopPropagation?.()
            if (initBusy) return
            wizardReturnFocusRef.current = true
            setWizardOpen(false)
            setInitDrafts({})
            setInitLastGov({})
          },
        },
          h('style', null, PANEL_CSS),
          message !== undefined ? h(MessageBar, { message, onClose: () => setMessage(undefined) }) : null,
          h('div', { className: 'dsh-tg-wiz-head' },
            h('div', null,
              h('h3', { className: 'dsh-tg-wiz-title', id: 'dsh-tg-wiz-title' }, reentry ? t("工具治理 · 重新运行初始化向导") : t("工具治理 · 初始化向导")),
              h('p', { className: 'dsh-tg-wiz-sub' }, reentry
                ? t("已按当前保存策略预填；取消不会改动现有配置。")
                : t("安装后默认零干预，完成以下 3 步盘点与选择后才会写入配置并生效。")),
            ),
            exitButton,
          ),
          h('div', { className: 'dsh-tg-wiz-steps', role: 'navigation', 'aria-label': t("初始化步骤") },
            stepPill(1, t("环境盘点"), scanned && wizardStep > 1),
            stepPill(2, t("初始策略"), wizardStep > 2),
            stepPill(3, t("确认生效"), false),
          ),
          body,
          h('div', { className: 'dsh-tg-wiz-footer' },
            wizardStep === 1
              ? h('span', { style: styles.dim }, t("第 1 / 3 步 · 环境盘点"))
              : h('button', {
                  type: 'button',
                  className: btnClass(),
                  disabled: initBusy,
                  onClick: () => setWizardStep(wizardStep - 1),
                }, t("← 上一步")),
            wizardStep === 3
              ? h('button', {
                  type: 'button',
                  className: btnClass('primary'),
                  disabled: initBusy,
                  onClick: () => commitInit(),
                }, initBusy ? t("保存中…") : (reentry ? t("保存并更新配置") : t("初始化并启用")))
              : h('button', {
                  type: 'button',
                  className: btnClass('primary'),
                  disabled: initBusy || (wizardStep === 1 && !scanned),
                  onClick: () => setWizardStep(wizardStep + 1),
                }, wizardStep === 1 ? t("下一步：选择初始策略 →") : t("下一步：确认生效 →")),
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
            h('h3', { style: styles.title }, t("工具治理")),
            h('span', {
              style: styles.dim,
              title: t("采样自最近 {p0} 个会话 · 全量定义 {p1} 字符 · 按英文 0.3 / 中文 0.6 tok/字估算", { p0: data?.scan?.sessions ?? 0, p1: formatChars(data?.scan?.totalChars ?? 0) }),
              'data-tg-tip': t("采样自最近 {p0} 个会话 · 全量定义 {p1} 字符 · 按英文 0.3 / 中文 0.6 tok/字估算", { p0: data?.scan?.sessions ?? 0, p1: formatChars(data?.scan?.totalChars ?? 0) }),
              'data-tg-tip-pos': 'below left',
            }, t("{p0} 工具 · {p1}", { p0: data?.scan?.toolCount ?? 0, p1: formatChars(typeof data?.scan?.totalTokens === 'number' ? data.scan.totalTokens : estimateTokens(data?.scan?.totalChars ?? 0)) })),
            // A refresh that only disables a menu item is invisible; the header
            // states what is happening without stealing focus.
            state.status === 'refreshing'
              ? h('span', { className: 'dsh-tg-badge', role: 'status', 'aria-live': 'polite' }, t("刷新中…"))
              : null,
          ),
          h('div', { style: styles.row },
            h('button', { type: 'button', className: btnClass(), disabled: busy, onClick: () => void rescan() }, t("扫描工具")),
            h('div', { className: 'dsh-tg-more-wrap', ref: moreRef },
              h('button', {
                type: 'button',
                className: btnClass(),
                'aria-label': t("更多操作"),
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
                    }, t("刷新状态")),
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
                    }, t("重新运行初始化向导")),
                    close
                      ? h('button', {
                          type: 'button',
                          role: 'menuitem',
                          className: 'dsh-tg-more-item',
                          onClick: () => { setMoreOpen(false); close() },
                        }, t("关闭面板"))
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
              h('span', { style: { flex: '1 1 auto' } }, t("已跳过初始化且尚未保存配置，所有预设仍保持直通零干预。")),
              h('button', {
                type: 'button',
                className: 'dsh-tg-linkbtn',
                onClick: () => { setWizardOpen(true); setWizardStep(scanned ? 2 : 1); setInitDrafts({}); setInitLastGov({}); },
              }, t("启动向导")))
          : null,
        message !== undefined ? h(MessageBar, { message, onClose: () => setMessage(undefined) }) : null,

        h('div', {
          className: 'dsh-tg-top-tabs',
          role: 'tablist',
          'aria-label': t("主视图"),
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
            t("策略"),
            anyDirty ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: t("存在未保存改动") }) : null,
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
          }, t("统计")),
        ),

        topTab === 'stats'
          ? h('div', { className: 'dsh-tg-tabpanel', role: 'tabpanel', id: 'dsh-tg-panel-stats', 'aria-labelledby': 'dsh-tg-tab-stats' }, renderStats())
          : h('div', { className: 'dsh-tg-tabpanel', role: 'tabpanel', id: 'dsh-tg-panel-config', 'aria-labelledby': 'dsh-tg-tab-config' },
              h(React.Fragment, null,
        scopeBar,
        preset === undefined
          ? h('div', { style: styles.alert(TOKEN.warn) }, t("没有可用的预设。"))
          : preset.stalePreset
            ? h('div', { style: styles.alert(TOKEN.warn) },
                h('div', null, t("预设「{p0}」已不在当前注册表中，其配置不参与任何裁剪。", { p0: presetLabel(preset) })),
                h('div', { style: styles.row },
                  h('button', {
                    type: 'button',
                    className: btnClass(),
                    disabled: busy,
                    onClick: () => void cleanStale(),
                  }, t("清理该预设的残留配置")),
                ),
              )
            : h(React.Fragment, null,
            // A broken preset still renders its editor — the saved record is
            // editable and may be repaired — but the user is told the host will
            // not load it and that the statistics are a projection.
            preset.broken === true
              ? h('div', { style: styles.alert(TOKEN.warn), role: 'status' },
                  h('div', null, t("预设「{p0}」的注册记录已损坏，宿主不会加载它。", { p0: presetLabel(preset) })),
                  h('div', { style: styles.dim }, t("下方策略仍可编辑与保存，但只有在预设恢复后才会生效；统计页该行的数字为推算值，不代表实际生效。")),
                )
              : null,
            draft.mode === 'governance'
              ? h(React.Fragment, null,
                  h('div', { className: 'dsh-tg-subnav' },
                    h('div', { className: 'dsh-tg-subnav-row' },
                      h('div', {
                        className: 'dsh-tg-subtabs',
                        role: 'tablist',
                        'aria-label': t("治理子视图"),
                        onKeyDown: tablistKeyHandler(SUB_TAB_IDS, subTab, setSubTab),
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
                          t("工具列表"),
                          dirty ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: t("策略未保存") }) : null,
                        ),
                        h('button', {
                          type: 'button',
                          role: 'tab',
                          id: 'dsh-tg-tab-slim',
                          'aria-controls': 'dsh-tg-panel-slim',
                          'aria-selected': subTab === 'slim',
                          tabIndex: subTab === 'slim' ? 0 : -1,
                          className: 'dsh-tg-subtab',
                          onClick: () => setSubTab('slim'),
                        },
                          t("精简描述（{p0}）", { p0: slimSelectedRows.length }),
                          pendingSlimRows.length > 0
                            ? h('span', { style: { ...styles.badge(TOKEN.warn), marginLeft: '4px' } }, t("待补 {p0}", { p0: pendingSlimRows.length }))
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
                          t("按需目录（{p0}）", { p0: deferredSaved.length }),
                          activeSummaryDirty ? h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true, title: t("摘要未保存") }) : null,
                        ),
                      ),
                      h('button', { type: 'button', className: 'dsh-tg-linkbtn', onClick: () => jumpToStats(preset.id) }, t("查看统计 →")),
                    ),
                    compactSummary,
                  ),
                  liveMetrics.residentCount > SPARSE_MODEL_RESIDENT_SOFT_CAP && dismissedSoftCapByPreset[preset.id] !== true
                    ? h('div', {
                        style: { ...styles.alert(TOKEN.warn), display: 'flex', alignItems: 'flex-start', gap: '8px' },
                        role: 'status',
                        'data-resident-soft-cap': 'true',
                      },
                        h('span', { style: { flex: '1 1 auto', minWidth: 0, lineHeight: 1.5 } },
                          t("提示：当前常驻暴露工具数为 {p0} 项（超过 {p1} 项建议值），可能影响稀疏/轻量模型的选工具精度；该提示不阻断保存，可直接保存或将低频工具设为「按需」。", { p0: liveMetrics.residentCount, p1: SPARSE_MODEL_RESIDENT_SOFT_CAP })),
                        h('button', {
                          type: 'button',
                          className: 'dsh-tg-alert-close',
                          'aria-label': t("关闭提示"),
                          title: t("关闭提示"),
                          onClick: () => setDismissedSoftCapByPreset(prev => ({ ...prev, [preset.id]: true })),
                        }, '×'),
                      )
                    : null,
                  policyView,
                  slimView,
                  summaryView,
                )
              : null,

            draft.mode === 'preset-only'
              ? (() => {
                  const ownSet = new Set(preset.presetOwn ?? [])
                  const keepSet = new Set(draft.keep ?? [])
                  const activePrefixes = (draft.keepPrefixes ?? []).filter(prefix => typeof prefix === 'string' && prefix.length > 0)
                  const matchedPrefixOf = name => activePrefixes.find(prefix => name.startsWith(prefix)) ?? null
                  const rowByName = new Map(rows.map(row => [row.name, row]))
                  const liveRows = rows.filter(row => !row.stale && !row.reserved)
                  // Pinned preset-own group: include both live exempt rows and any
                  // presetOwn names even if absent from `rows` in minimal fixtures.
                  const ownRowMap = new Map()
                  for (const name of preset.presetOwn ?? []) {
                    const existing = rowByName.get(name)
                    ownRowMap.set(name, existing ?? { name, chars: 0, tokens: 0, rate: null, exempt: true, upstream: false, reserved: false, stale: false })
                  }
                  for (const row of liveRows) {
                    if (row.exempt && !ownRowMap.has(row.name)) ownRowMap.set(row.name, row)
                  }
                  const ownRows = [...ownRowMap.values()]
                  const globalLiveRows = liveRows.filter(row => !ownRowMap.has(row.name))

                  const statusOfGlobal = row => {
                    if (matchedPrefixOf(row.name) !== null) return 'prefix'
                    return keepSet.has(row.name) ? 'extra' : 'blocked'
                  }
                  let prefixHitCount = 0
                  let keptGlobalCount = 0
                  let blockedGlobalCount = 0
                  for (const row of globalLiveRows) {
                    const st = statusOfGlobal(row)
                    if (st === 'prefix') {
                      prefixHitCount += 1
                      keptGlobalCount += 1
                    } else if (st === 'extra') {
                      keptGlobalCount += 1
                    } else {
                      blockedGlobalCount += 1
                    }
                  }
                  const keptTotalCount = ownRows.length + keptGlobalCount

                  const matchesPresetOnlyFilter = status => {
                    if (presetOnlyFilter === 'all') return true
                    if (presetOnlyFilter === 'kept') return status === 'own' || status === 'prefix' || status === 'extra'
                    if (presetOnlyFilter === 'blocked') return status === 'blocked'
                    if (presetOnlyFilter === 'own') return status === 'own'
                    if (presetOnlyFilter === 'prefix') return status === 'prefix'
                    return true
                  }
                  const searching = policyQueryTerm.length > 0
                  const matchesQuery = (row, clusterLabel = '') => {
                    if (!searching) return true
                    const summaryText = toolListSummary(row, summaryOverrides).text.toLowerCase()
                    const factorySummaryText = typeof row.summary === 'string' ? row.summary.toLowerCase() : ''
                    const rawDescriptionText = typeof row.description === 'string' ? row.description.replace(/\s+/gu, ' ').toLowerCase() : ''
                    return row.name.toLowerCase().includes(policyQueryTerm)
                      || clusterLabel.includes(policyQueryTerm)
                      || summaryText.includes(policyQueryTerm)
                      || factorySummaryText.includes(policyQueryTerm)
                      || rawDescriptionText.includes(policyQueryTerm)
                  }

                  const visibleOwnRows = ownRows.filter(row =>
                    matchesPresetOnlyFilter('own')
                    && matchesQuery(row, t("预设自带工具").toLowerCase()),
                  )
                  const visibleGlobalNames = new Set(
                    globalLiveRows
                      .filter(row => matchesPresetOnlyFilter(statusOfGlobal(row)) && matchesQuery(row, policyClusterNameByTool.get(row.name) ?? ''))
                      .map(row => row.name),
                  )
                  const presetOnlyClusters = (preset?.tools ?? []).map(cluster => ({
                    ...cluster,
                    tools: cluster.tools
                      .filter(item => visibleGlobalNames.has(item.name))
                      .map(item => {
                        const fullRow = rowByName.get(item.name)
                        return fullRow ? { ...item, ...fullRow } : item
                      }),
                  })).filter(cluster => cluster.tools.length > 0)

                  const ownKey = `${preset.id}:__preset_own__`
                  const ownCollapsed = searching
                    ? (collapsedInSearch[ownKey] ?? false)
                    : collapsed[ownKey] === true
                  const toggleClusterCollapse = key => {
                    const currentCol = searching
                      ? (collapsedInSearch[key] ?? false)
                      : collapsed[key] === true
                    if (searching) {
                      setCollapsedInSearch(previous => ({ ...previous, [key]: !currentCol }))
                      setCollapsed(previous => ({ ...previous, [key]: !currentCol }))
                    } else {
                      setCollapsed(previous => ({ ...previous, [key]: !currentCol }))
                    }
                  }

                  const binaryLabels = { kept: t("保留"), blocked: t("屏蔽") }
                  const statsRef = modeStats ?? liveMetrics

                  return h(React.Fragment, null,
                    preset.presetUnsupported
                      ? h('div', { style: styles.alert(TOKEN.warn) }, t("该预设使用 PTC 根：无法枚举预设自带绑定，已降级为不裁剪。"))
                      : null,
                    h('div', { className: 'dsh-tg-subnav' },
                      h('div', {
                        className: 'dsh-tg-subnav-metrics',
                        role: 'status',
                        'aria-label': t("当前草稿指标"),
                      },
                        h('span', { className: 'dsh-tg-subnav-metrics-line' },
                          h('span', {
                            className: 'dsh-tg-metric-item',
                            title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                            'data-tg-tip': t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                            'data-tg-tip-pos': 'below left',
                          },
                            t("常驻"),
                            h('strong', null, formatChars(statsRef.residentTokens)),
                            h('span', { style: styles.dim }, t("（{p0} 字）", { p0: formatChars(statsRef.residentChars) })),
                          ),
                          deltaLabel !== '' ? h('span', { className: 'dsh-tg-kpi-delta' }, deltaLabel) : null,
                          h('span', { className: 'dsh-tg-metric-item' },
                            t("· 净节省"),
                            h('strong', { className: statsRef.netSaving > 0 ? 'dsh-tg-metric-saving' : undefined }, `${Math.round(statsRef.netSaving * 100)}%`),
                          ),
                        ),
                        h('span', { className: 'dsh-tg-subnav-metrics-sub' },
                          h('span', { className: 'dsh-tg-metric-item' },
                            t("常驻"),
                            h('strong', null, t("{p0} / {p1} 项", { p0: statsRef.residentCount, p1: statsRef.activeTotalCount })),
                          ),
                          h('span', { className: 'dsh-tg-metric-item' },
                            t("· 屏蔽"),
                            h('strong', null, String(residue.blockedCount)),
                          ),
                          prefixHitCount > 0
                            ? h('span', { className: 'dsh-tg-metric-item' },
                                t("· 前缀命中"),
                                h('strong', null, String(prefixHitCount)),
                              )
                            : null,
                          h('button', {
                            type: 'button',
                            className: 'dsh-tg-linkbtn',
                            style: { marginLeft: '4px' },
                            onClick: () => jumpToStats(preset.id),
                          }, t("查看统计 →")),
                        ),
                      ),
                    ),
                    h('div', { className: 'dsh-tg-pane', 'data-pane': 'preset-only' },
                      h('div', { className: 'dsh-tg-prefix-bar' },
                        h('span', { className: 'dsh-tg-prefix-label' }, t("前缀保留")),
                        h('div', { className: 'dsh-tg-chips' },
                          draft.keepPrefixes.length === 0
                            ? h('span', { style: styles.dim }, t("暂无前缀规则（如 maid_ 或 mcp__github__）"))
                            : draft.keepPrefixes.map(prefix => {
                                const hits = globalLiveRows.filter(row => row.name.startsWith(prefix)).length
                                const tipText = hits > 0
                                  ? t("命中当前 {p0} 个已安装工具，并对未来新装同前缀工具生效", { p0: hits })
                                  : t("暂未命中已安装工具，将对未来新装同前缀工具生效")
                                return h('span', {
                                  key: prefix,
                                  className: 'dsh-tg-chip',
                                  'data-tg-tip': tipText,
                                  'data-tg-tip-pos': 'below',
                                },
                                  h('span', { style: styles.mono }, prefix),
                                  h('span', { className: 'dsh-tg-chip-meta' }, hits > 0 ? t("命中 {p0}", { p0: hits }) : t("待匹配")),
                                  h('button', {
                                    type: 'button',
                                    className: 'dsh-tg-chip-rm',
                                    'aria-label': t("移除前缀 {p0}", { p0: prefix }),
                                    onClick: () => updateDraft({ keepPrefixes: draft.keepPrefixes.filter(value => value !== prefix) }),
                                  }, '×'),
                                )
                              }),
                        ),
                        h('div', { className: 'dsh-tg-prefix-add' },
                          h('input', {
                            className: 'dsh-tg-input',
                            placeholder: t("例如 maid_ 或 mcp__github__"),
                            'aria-label': t("添加前缀保留"),
                            value: prefixInput,
                            onChange: event => setPrefixInput(event.target.value),
                            onKeyDown: event => {
                              if (event.key === 'Enter') addPrefix(event.currentTarget.value)
                            },
                          }),
                          h('button', {
                            type: 'button',
                            className: btnClass(),
                            onClick: () => addPrefix(prefixInput),
                          }, t("添加")),
                        ),
                      ),
                      h('div', { className: 'dsh-tg-toolbar' },
                        renderSearchBox({
                          value: query,
                          onChange: setQuery,
                          placeholder: t("搜索工具或簇名…"),
                          ariaLabel: t("搜索工具"),
                        }),
                        h('select', {
                          className: 'dsh-tg-select',
                          'aria-label': t("按状态筛选"),
                          value: presetOnlyFilter,
                          onChange: event => setPresetOnlyFilter(event.target.value),
                        },
                          h('option', { value: 'all' }, t("全部状态")),
                          h('option', { value: 'kept' }, t("保留（{p0}）", { p0: keptTotalCount })),
                          h('option', { value: 'blocked' }, t("屏蔽（{p0}）", { p0: blockedGlobalCount })),
                          ownRows.length > 0 ? h('option', { value: 'own' }, t("预设自带（{p0}）", { p0: ownRows.length })) : null,
                          h('option', { value: 'prefix' }, t("前缀命中（{p0}）", { p0: prefixHitCount })),
                        ),
                        h('button', {
                          type: 'button',
                          className: btnClass(),
                          disabled: draft.keep.length === 0,
                          'data-tg-tip': t("仅清空单工具额外保留，不影响前缀保留规则"),
                          'data-tg-tip-pos': 'below',
                          onClick: clearExtraKeep,
                        }, draft.keep.length > 0 ? t("清空额外保留（{p0}）", { p0: draft.keep.length }) : t("清空额外保留")),
                        staleCount > 0
                          ? h('span', { className: 'dsh-tg-tip-wrap is-below' },
                              h('button', {
                                type: 'button',
                                className: btnClass(),
                                disabled: busy,
                                onClick: () => void cleanStale(),
                              }, t("清理失效（{p0}）", { p0: staleCount })),
                              h('span', { className: 'dsh-tg-popover', role: 'tooltip' },
                                h('span', { className: 'dsh-tg-popover-body' },
                                  t("从配置中移除已卸载插件残留的失效条目：{p0}", {
                                    p0: staleRows.slice(0, 8).map(row => row.name).join(', ') + (staleRows.length > 8 ? ` (+${staleRows.length - 8})` : ''),
                                  })),
                              ),
                            )
                          : null,
                      ),
                      h('div', { className: 'dsh-tg-tool dsh-tg-tool-head is-preset-only' },
                        h('span', {
                          className: 'dsh-tg-col-head',
                          'data-tg-tip': t("工具名"),
                          'data-tg-tip-pos': 'below',
                        }, t("工具")),
                        h('span', {
                          className: 'dsh-tg-num dsh-tg-col-head',
                          'data-tg-tip': t("工具定义估算 tokens（英文 0.3 / 中文 0.6 tok/字）：常驻时计入首轮上下文，数值越大越占预算"),
                          'data-tg-tip-pos': 'below',
                        }, t("Tokens")),
                        h('span', {
                          className: 'dsh-tg-num dsh-tg-col-head',
                          'data-tg-tip': t("使用率 = 调用过该工具的采样会话数 ÷ 采样窗口内可见或调用过该工具的会话数；悬停行内数字可看具体样本"),
                          'data-tg-tip-pos': 'below',
                        }, t("使用率")),
                        h('span', {
                          className: 'dsh-tg-col-head',
                          style: { justifySelf: 'end' },
                          'data-tg-tip': t("预设自带：始终保留；前缀命中：由前缀规则锁定保留；自管：上游自管工具"),
                          'data-tg-tip-pos': 'below',
                        }, t("状态")),
                        h('span', {
                          className: 'dsh-tg-col-head',
                          style: { justifySelf: 'end' },
                          'data-tg-tip': t("保留：在「仅自带工具」下对该预设可见；屏蔽：从全局工具层裁剪"),
                          'data-tg-tip-pos': 'below',
                        }, t("策略")),
                      ),
                      h('div', { className: 'dsh-tg-cluster-list' },
                        visibleOwnRows.length === 0 && presetOnlyClusters.length === 0
                          ? h('div', { style: { ...styles.hint, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                              h('span', null,
                                searching
                                  ? t("没有匹配「{p0}」的工具。", { p0: query.trim() })
                                  : t("当前筛选条件下没有匹配的工具。")),
                              searching || presetOnlyFilter !== 'all'
                                ? h('button', {
                                    type: 'button',
                                    className: 'dsh-tg-linkbtn',
                                    onClick: () => { setPresetOnlyFilter('all'); setQuery('') },
                                  }, t("清除筛选"))
                                : null,
                            )
                          : h(React.Fragment, null,
                              visibleOwnRows.length > 0
                                ? h('div', {
                                    key: '__preset_own__',
                                    className: ownCollapsed ? 'dsh-tg-cluster is-pinned is-collapsed' : 'dsh-tg-cluster is-pinned',
                                  },
                                    h('div', { className: 'dsh-tg-cluster-head' },
                                      h('button', {
                                        type: 'button',
                                        className: 'dsh-tg-cluster-toggle',
                                        'aria-expanded': !ownCollapsed,
                                        onClick: () => toggleClusterCollapse(ownKey),
                                      },
                                        h('span', { 'aria-hidden': true }, ownCollapsed ? '▸' : '▾'),
                                        h('span', null, t("预设自带工具")),
                                        h('span', { style: styles.dim }, t("{p0} 个 · 始终保留", { p0: visibleOwnRows.length })),
                                      ),
                                      h('span', { style: styles.dim }, t("只读")),
                                    ),
                                    ownCollapsed
                                      ? null
                                      : visibleOwnRows.map(item => {
                                          const tok = rowTokens(item)
                                          const descInfo = toolListSummary(item, summaryOverrides)
                                          const descTip = toolDescriptionTip(item, descInfo)
                                          return h('div', { key: item.name, className: 'dsh-tg-tool is-preset-only' },
                                            h('div', { className: 'dsh-tg-tool-name-cell' },
                                              h('div', { className: 'dsh-tg-tool-name-row' },
                                                h('span', { className: 'dsh-tg-tool-name', title: item.name }, item.name),
                                              ),
                                              descInfo.text.length > 0
                                                ? h('span', {
                                                    className: 'dsh-tg-tool-desc',
                                                    'data-tg-tip': descTip,
                                                    tabIndex: 0,
                                                  }, descInfo.text)
                                                : null,
                                            ),
                                            h('span', {
                                              className: 'dsh-tg-num',
                                              style: { cursor: 'help' },
                                              'data-tg-tip': t("工具定义约 {p0} tok（{p1} 字符；常驻时计入首轮上下文，按英文 0.3 / 中文 0.6 tok/字估算）", { p0: formatChars(tok), p1: formatChars(item.chars ?? 0) }),
                                              'aria-label': t("工具定义估算 {p0} tokens", { p0: formatChars(tok) }),
                                            }, formatChars(tok)),
                                            h('span', {
                                              className: 'dsh-tg-num',
                                              style: { cursor: 'help' },
                                              'data-tg-tip': item.rate === null || item.rate === undefined
                                                ? t("使用率：采样窗口内该工具未出现过，暂无可比数据")
                                                : t("使用率：{p0}（{p1} 个会话调用过 / {p2} 个会话可见或调用过）", { p0: formatRate(item.rate), p1: item.callSessions ?? '?', p2: item.visibleSessions ?? '?' }),
                                              'aria-label': t("使用率 {p0}", { p0: formatRate(item.rate) }),
                                            }, formatRate(item.rate)),
                                            h('div', { className: 'dsh-tg-tool-badges' },
                                              h('span', {
                                                style: styles.badge(TOKEN.ok),
                                                'data-tg-tip': t("预设自带工具，在「仅自带工具」下始终保留"),
                                                'data-tg-tip-pos': 'above',
                                              }, t("预设自带")),
                                            ),
                                            h(Segmented, {
                                              value: 'kept',
                                              options: ['kept', 'blocked'],
                                              labels: binaryLabels,
                                              onChange: () => {},
                                              disabled: true,
                                              title: t("预设自带工具不可屏蔽"),
                                              ariaLabel: t("{p0} 白名单策略（预设自带，不可修改）", { p0: item.name }),
                                            }),
                                          )
                                        }),
                                  )
                                : null,
                              presetOnlyClusters.map(cluster => {
                                const key = `${preset.id}:${cluster.id}`
                                const isCollapsed = searching
                                  ? (collapsedInSearch[key] ?? false)
                                  : collapsed[key] === true
                                const editable = cluster.tools.filter(item => matchedPrefixOf(item.name) === null)
                                const allKept = editable.length > 0 && editable.every(item => keepSet.has(item.name))
                                const allBlocked = editable.length > 0 && editable.every(item => !keepSet.has(item.name))
                                const clusterValue = allKept ? 'kept' : allBlocked ? 'blocked' : 'mixed'
                                return h('div', {
                                  key: cluster.id,
                                  className: isCollapsed ? 'dsh-tg-cluster is-collapsed' : 'dsh-tg-cluster',
                                },
                                  h('div', { className: 'dsh-tg-cluster-head' },
                                    h('button', {
                                      type: 'button',
                                      className: 'dsh-tg-cluster-toggle',
                                      'aria-expanded': !isCollapsed,
                                      onClick: () => toggleClusterCollapse(key),
                                    },
                                      h('span', { 'aria-hidden': true }, isCollapsed ? '▸' : '▾'),
                                      h('span', null, cluster.name),
                                      h('span', { style: styles.dim }, t("{p0} 个", { p0: cluster.tools.length })),
                                    ),
                                    editable.length > 0
                                      ? h(Segmented, {
                                          value: clusterValue,
                                          options: ['kept', 'blocked'],
                                          labels: binaryLabels,
                                          onChange: next => setPresetOnlyClusterKeep(cluster.tools, next === 'kept'),
                                          ariaLabel: t("{p0} 工具簇白名单策略", { p0: cluster.name }),
                                        })
                                      : h('span', { style: styles.dim }, t("全部由前缀规则保留")),
                                  ),
                                  isCollapsed
                                    ? null
                                    : cluster.tools.map(item => {
                                        const pref = matchedPrefixOf(item.name)
                                        const kept = pref !== null || keepSet.has(item.name)
                                        const tok = rowTokens(item)
                                        const rowBadges = []
                                        if (pref !== null) {
                                          rowBadges.push(h('span', {
                                            key: 'prefix-hit',
                                            style: styles.badge(TOKEN.brand),
                                            'data-tg-tip': t("由前缀「{p0}」保留，移除该前缀后可单行屏蔽", { p0: pref }),
                                            'data-tg-tip-pos': 'above',
                                          }, t("前缀命中")))
                                        }
                                        if (item.upstream) {
                                          rowBadges.push(h('span', {
                                            key: 'upstream',
                                            style: styles.badge(TOKEN.warn),
                                            'data-tg-tip': t("上游自管工具；在「仅自带工具」下未加入白名单时同样会被屏蔽"),
                                            'data-tg-tip-pos': 'above',
                                          }, t("自管")))
                                        }
                                        const descInfo = toolListSummary(item, summaryOverrides)
                                        const descTip = toolDescriptionTip(item, descInfo)
                                        return h('div', { key: item.name, className: 'dsh-tg-tool is-preset-only' },
                                          h('div', { className: 'dsh-tg-tool-name-cell' },
                                            h('div', { className: 'dsh-tg-tool-name-row' },
                                              h('span', { className: 'dsh-tg-tool-name', title: item.name }, item.name),
                                            ),
                                            descInfo.text.length > 0
                                              ? h('span', {
                                                  className: 'dsh-tg-tool-desc',
                                                  'data-tg-tip': descTip,
                                                  tabIndex: 0,
                                                }, descInfo.text)
                                              : null,
                                          ),
                                          h('span', {
                                            className: 'dsh-tg-num',
                                            style: { cursor: 'help' },
                                            'data-tg-tip': t("工具定义约 {p0} tok（{p1} 字符；常驻时计入首轮上下文，按英文 0.3 / 中文 0.6 tok/字估算）", { p0: formatChars(tok), p1: formatChars(item.chars ?? 0) }),
                                            'aria-label': t("工具定义估算 {p0} tokens", { p0: formatChars(tok) }),
                                          }, formatChars(tok)),
                                          h('span', {
                                            className: 'dsh-tg-num',
                                            style: { cursor: 'help' },
                                            'data-tg-tip': item.rate === null || item.rate === undefined
                                              ? t("使用率：采样窗口内该工具未出现过，暂无可比数据")
                                              : t("使用率：{p0}（{p1} 个会话调用过 / {p2} 个会话可见或调用过）", { p0: formatRate(item.rate), p1: item.callSessions ?? '?', p2: item.visibleSessions ?? '?' }),
                                            'aria-label': t("使用率 {p0}", { p0: formatRate(item.rate) }),
                                          }, formatRate(item.rate)),
                                          h('div', { className: 'dsh-tg-tool-badges' }, rowBadges),
                                          h(Segmented, {
                                            value: kept ? 'kept' : 'blocked',
                                            options: ['kept', 'blocked'],
                                            labels: binaryLabels,
                                            disabled: pref !== null,
                                            title: pref !== null ? t("由前缀「{p0}」保留，移除该前缀后可单行屏蔽", { p0: pref }) : undefined,
                                            onChange: next => setPresetOnlyKeep(item.name, next === 'kept'),
                                            ariaLabel: pref !== null
                                              ? t("{p0} 白名单策略（由前缀 {p1} 保留）", { p0: item.name, p1: pref })
                                              : t("{p0} 白名单策略", { p0: item.name }),
                                          }),
                                        )
                                      }),
                                )
                              }),
                            ),
                      ),
                      h('p', { style: styles.hint }, t("仅保留预设自带工具、单工具额外保留与前缀保留规则命中的工具，其余全局工具一律屏蔽；改动对主会话与同预设子代理同时生效。")),
                    ),
                  )
                })()
              : null,

            draft.mode === 'passthrough'
              ? h('div', { style: styles.card },
                  h('p', { style: styles.hint }, t("直通模式不注册装载器、不改写提示、不裁剪工具；该预设不写入任何工具状态。")),
                  h('p', { style: styles.hint },
                    t("当前预计首轮工具定义 {p0}（{p1} 字符）", { p0: formatChars(modeStats?.residentTokens ?? 0), p1: formatChars(modeStats?.residentChars ?? 0) }),
                    t("（另含内置自管 {p0} 项）。", { p0: modeStats?.upstreamCount ?? 0 })),
                  h('div', { style: styles.row },
                    h('button', {
                      type: 'button',
                      className: 'dsh-tg-linkbtn',
                      onClick: () => jumpToStats(preset.id),
                    }, t("在「统计」中查看该预设占用分布 →"))),
                )
              : null,

            h('details', { className: 'dsh-tg-details' },
              h('summary', null,
                h('span', { className: 'dsh-tg-details-title', title: policyPath }, t("查看配置文件 · {p0}", { p0: policyPath })),
                h('span', {
                  style: { ...styles.dim, flexShrink: 0 },
                  title: data?.config?.updatedAt ? t("UTC 完整时间：{p0}", { p0: data.config.updatedAt }) : undefined,
                }, configExists
                  ? (data?.config?.updatedAt ? t("已保存 {p0}", { p0: formatSavedAt(data.config.updatedAt) }) : t("已保存"))
                  : t("尚未保存配置")),
              ),
              h('div', { style: { ...styles.dim, wordBreak: 'break-all' } }, policyPath),
              h('pre', { className: 'dsh-tg-pre' }, JSON.stringify({ [preset.id]: draft }, null, 2)),
            ),

            activeDirty
              ? h('div', { className: 'dsh-tg-float-bar', role: 'region', 'aria-label': t("未保存改动操作条") },
                  h('div', { style: styles.row },
                    h('span', { className: 'dsh-tg-dirty-dot', 'aria-hidden': true }),
                    h('span', { style: { fontSize: '12px', fontWeight: 500 } },
                      inSummaryView
                        ? t("目录未保存")
                        : pendingSlimRows.length > 0
                          ? t("策略未保存 · 还有 {p0} 项精简待补文案", { p0: pendingSlimRows.length })
                          : slimDraftDirty && !dirty
                            ? t("精简草稿未保存")
                            : dirty && slimDraftDirty
                              ? t("策略与精简草稿未保存")
                              : t("策略未保存")),
                  ),
                  h('div', { style: styles.row },
                    firstOtherDirty !== undefined
                      ? h('button', {
                          type: 'button',
                          className: 'dsh-tg-linkbtn',
                          disabled: summaryBusy || slimBusy || busy,
                          title: t("切换到「{p0}」处理它的未保存草稿", { p0: presetLabel(firstOtherDirty) }),
                          onClick: () => switchPreset(firstOtherDirty.id),
                        }, t("另有 {p0} 个预设未保存 →", { p0: otherDirty }))
                      : null,
                    h('button', {
                      type: 'button',
                      className: btnClass(),
                      disabled: inSummaryView ? summaryBusy : (busy || slimBusy),
                      onClick: () => {
                        if (inSummaryView) summaryActions.current?.discard?.()
                        else discardPolicy()
                      },
                    }, t("撤销")),
                    !inSummaryView && pendingSlimRows.length > 0
                      ? (subTab === 'slim'
                          ? h('button', {
                              type: 'button',
                              className: btnClass('primary'),
                              disabled: busy || slimBusy || !pendingSlimAllValid,
                              title: pendingSlimAllValid ? t("一次性保存所有待补精简文案并提交当前策略") : t("请先为全部待补齐工具填写或起草合法长度的精简文案"),
                              onClick: () => void saveSlimEntries(pendingSlimRows, { alsoCommitPolicy: true }),
                            }, slimBusy ? t("保存中…") : t("保存文案并生效策略"))
                          : h('button', {
                              type: 'button',
                              className: btnClass('primary'),
                              disabled: busy || slimBusy,
                              // The block has an alternative the user may not
                              // know about: undoing those rows needs no copy.
                              title: t("补齐这些工具的精简文案后即可保存策略；也可以把对应工具改回「常驻」或「按需」，同样能解除阻塞"),
                              onClick: () => openPendingSlim(),
                            }, t("去补齐 {p0} 条精简文案 →", { p0: pendingSlimRows.length })))
                      : null,
                    h('button', {
                      type: 'button',
                      className: btnClass(!inSummaryView && pendingSlimRows.length > 0 ? undefined : 'primary'),
                      disabled: inSummaryView ? summaryBusy : (busy || slimBusy || pendingSlimRows.length > 0),
                      title: !inSummaryView && pendingSlimRows.length > 0
                        ? t("需先补齐 {p0} 条精简文案后再保存策略", { p0: pendingSlimRows.length })
                        : undefined,
                      onClick: () => {
                        if (inSummaryView) summaryActions.current?.save?.()
                        else void save()
                      },
                    }, (inSummaryView ? summaryBusy : busy) ? t("保存中…") : (inSummaryView ? t("保存目录") : t("保存"))),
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
          out.push({ id: 'other', name: t("其他工具"), builtin: false, defaultHint: '', items: leftovers })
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
      const [dismissedSoftCapByPreset, setDismissedSoftCapByPreset] = useState({})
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
          if (data?.corrupt === true) warnings.push(t("摘要覆盖表损坏或版本不兼容，当前未加载任何覆盖。"))
          for (const warning of Array.isArray(data?.warnings) ? data.warnings : []) {
            if (typeof warning === 'string' && warning.length > 0) warnings.push(warning)
          }
          setLoadWarnings(warnings)
          setStatus('ready')
        } catch (error) {
          if (alive.current) {
            setStatus('error')
            setMessage({ tone: 'error', text: t("摘要覆盖表读取失败：{p0}", { p0: String(error?.message ?? error) }) })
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
              ? t("起草模型已重置为「{p0}」。", { p0: fallback })
              : t("起草模型已改为 {p0} / {p1}。", { p0: data?.route?.provider ?? effectivePlan.provider, p1: data?.route?.model ?? effectivePlan.model }),
          })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("保存起草模型失败：{p0}", { p0: String(error?.message ?? error) }) })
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
            text: t("摘要挡位已改为「{p0}」：{p1} 字以内，{p2} 条/批，maxTokens {p3}。", { p0: spec.label ?? tier, p1: spec.max ?? '?', p2: spec.batch ?? '?', p3: spec.maxTokens ?? '?' })
              + t("下一次起草按新挡位执行，已保存的摘要与当前会话目录不变。"),
          })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("保存挡位失败：{p0}", { p0: String(error?.message ?? error) }) })
        } finally {
          if (alive.current) setRouting(false)
        }
      }, [effectivePlan.lengthTier, onPlanChange])

      const chooseLanguage = useCallback(async event => {
        const nextLang = event.target.value
        if (nextLang === (effectivePlan.language ?? 'en')) return
        setRouting(true)
        setMessage(undefined)
        try {
          const data = await request('/draft-language', { method: 'PUT', body: JSON.stringify({ language: nextLang }) })
          if (!alive.current) return
          const merged = data?.draft ?? { language: nextLang }
          setPlan(previous => ({ ...previous, ...merged }))
          if (typeof onPlanChange === 'function') {
            onPlanChange(previous => ({ ...previous, ...merged }))
          }
          const labels = draftLanguageLabels()
          setMessage({
            tone: 'ok',
            text: t("生成语言已改为「{p0}」。已存或出厂文案需重新起草才会切换语言，新会话目录将自动应用。", { p0: labels[nextLang] ?? nextLang }),
          })
          if (typeof onSaved === 'function') await onSaved({ silent: true })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("保存生成语言失败：{p0}", { p0: String(error?.message ?? error) }) })
        } finally {
          if (alive.current) setRouting(false)
        }
      }, [effectivePlan.language, onPlanChange, onSaved])

      // Dirty means "differs from what is stored", not "differs from the
      // factory text": an untouched override is already saved and must not
      // keep the save button enabled. Single-tool deferred clusters hide their
      // hint row and preserve any previously saved hint on disk untouched.
      const deferredNames = deferred.map(item => item.name)
      const deferredClusterCounts = Object.fromEntries(
        deferredGroups.filter(item => item.id !== 'other').map(item => [item.id, item.items.length]),
      )
      const deferredClusterIds = deferredGroups
        .filter(item => item.id !== 'other' && item.items.length >= 2)
        .map(item => item.id)
      const liveClusterHints = () => {
        const out = {}
        for (const group of deferredGroups) {
          if (group.id === 'other') continue
          out[group.id] = group.items.length >= 2 ? hintValueOf(group.id).trim() : ''
        }
        return out
      }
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
          setMessage({ tone: 'warn', text: t("当前预设没有可起草的工具。") })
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
          const currentClusterHints = liveClusterHints()
          for (let index = 0; index < batches.length; index += 1) {
            setProgress({ current: index + 1, total: totalBatches })
            const data = await request('/summaries/draft', {
              method: 'POST',
              body: JSON.stringify({
                preset: preset.id,
                names: batches[index],
                includeClusterHints: true,
                clusterHints: currentClusterHints,
                clusterToolCounts: deferredClusterCounts,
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
                text: t("已起草 {p0} 条工具摘要{p1}{p2}，逐条确认后保存。", { p0: filled, p1: filledClusters > 0 ? t('与 {p0} 条簇导语', { p0: filledClusters }) : '', p2: pending.length > 0 ? '' : t('（含已覆盖项，已重新生成）') }),
              }
            : { tone: 'warn', text: t("没有可起草的条目，或模型未返回文本。") })
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("起草失败：{p0}", { p0: String(error?.message ?? error) }) })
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
          const group = deferredGroups.find(item => item.items.some(tool => tool.name === name))
          const siblingTools = group && group.items.length >= 2
            ? group.items
                .filter(tool => tool.name !== name)
                .map(tool => {
                  const summary = valueOf(tool.name).trim()
                  return summary.length > 0 ? { name: tool.name, summary } : { name: tool.name }
                })
            : []
          const data = await request('/summaries/draft', {
            method: 'POST',
            body: JSON.stringify({
              preset: preset.id,
              names: [name],
              clusterHints: liveClusterHints(),
              clusterToolCounts: deferredClusterCounts,
              ...(siblingTools.length > 0 ? { siblingTools } : {}),
            }),
          })
          if (!alive.current) return
          const text = data?.drafts?.[name]
          if (typeof text === 'string' && text.length > 0) {
            updateDrafts(previous => ({ ...previous, [name]: text }))
            setMessage({ tone: 'ok', text: t("已重起草「{p0}」，确认后保存。", { p0: name }) })
          } else {
            setMessage({ tone: 'warn', text: t("模型没有返回「{p0}」的文本，该行保持不变。", { p0: name }) })
          }
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("重起草失败：{p0}", { p0: String(error?.message ?? error) }) })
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
        if ((fullGroup.items ?? []).length < 2) return
        const names = (fullGroup.items ?? []).slice(0, tierPlan.spec.batch).map(item => item.name)
        if (names.length === 0) return
        setDrafting(true)
        setProgress({ current: 1, total: 1 })
        setMessage(undefined)
        try {
          const data = await request('/summaries/draft', {
            method: 'POST',
            body: JSON.stringify({
              preset: preset.id,
              names,
              includeClusterHints: true,
              clusterHints: liveClusterHints(),
              clusterToolCounts: deferredClusterCounts,
            }),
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
            setMessage({ tone: 'ok', text: t("已重起草「{p0}」簇导语，确认后保存。", { p0: group.name }) })
          } else {
            setMessage({ tone: 'warn', text: t("模型没有返回「{p0}」的簇导语，当前内容保持不变。", { p0: group.name }) })
          }
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("重起草簇导语失败：{p0}", { p0: String(error?.message ?? error) }) })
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
              ? t("没有需要保存的改动。")
              : t("已保存目录覆盖（修改 {p0} 项，删除 {p1} 项）；当前会话目录保持冻结，新会话生效。", { p0: changedCount, p1: removedCount }),
          })
          // Re-read /state so the catalog preview reflects the saved text.
          if (typeof onSaved === 'function') onSaved()
        } catch (error) {
          if (alive.current) setMessage({ tone: 'error', text: t("保存失败：{p0}", { p0: String(error?.message ?? error) }) })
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
        setMessage({ tone: 'warn', text: t("已放弃按需目录的未保存改动。") })
      }, [updateDrafts, updateResets, updateClusterDrafts, updateClusterResets])

      useEffect(() => {
        if (typeof onDirtyChange === 'function') onDirtyChange(dirty)
        // The panel keeps the drafts of every preset across sub-view, mode and
        // top-tab switches, so the reported dirty state stays true until the
        // draft is saved or discarded instead of being cleared on unmount.
      }, [dirty, onDirtyChange, preset?.id])

      useEffect(() => {
        if (actionsRef !== null && typeof actionsRef === 'object') actionsRef.current = { save, discard, dirty }
      }, [actionsRef, save, discard, dirty])

      if (status === 'loading') return h('p', { style: styles.hint }, t("正在读取摘要覆盖表…"))
      const warningBanner = loadWarnings.length === 0
        ? null
        : h('div', { style: styles.alert(TOKEN.warn) }, loadWarnings.join(' '))
      // A failed read is not an empty catalog: say so and offer a retry,
      // otherwise the user sees "目录为空" and assumes their overrides vanished.
      if (status === 'error') {
        return h('div', { style: styles.card },
          message !== undefined ? h(MessageBar, { message, onClose: () => setMessage(undefined) }) : null,
          h('div', { style: styles.row },
            h('button', { type: 'button', className: btnClass(), onClick: () => { setStatus('loading'); void load() } }, t("重试")),
          ),
        )
      }
      if (deferred.length === 0) return h('div', null, warningBanner, h('p', { style: styles.hint }, t("当前预设没有已保存的按需披露工具，按需目录为空。")))

      const queryTerm = query.trim().toLowerCase()
      const overriddenCount = deferred.filter(item => valueOf(item.name).trim() !== factoryText(item.name)).length
      const isItemDirtyOf = item => {
        const stored = typeof saved[item.name] === 'string' ? saved[item.name] : factoryText(item.name)
        return valueOf(item.name).trim() !== stored.trim()
      }
      const dirtyItemCount = deferred.filter(isItemDirtyOf).length
      const visibleGroups = deferredGroups.map(group => {
        const supportsHint = group.id !== 'other' && group.items.length >= 2
        const hintText = supportsHint ? hintValueOf(group.id) : ''
        const storedHint = supportsHint
          ? (typeof savedClusters[group.id] === 'string' ? savedClusters[group.id] : group.defaultHint)
          : ''
        const isHintDirty = supportsHint && hintText.trim() !== storedHint.trim()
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
        return { ...group, items, supportsHint, isHintDirty, groupMatchesQuery }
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
            placeholder: t("搜索工具、簇名或摘要…"),
            ariaLabel: t("搜索按需目录工具"),
          }),
          h('select', {
            className: 'dsh-tg-select',
            'aria-label': t("按目录状态筛选"),
            value: filter,
            onChange: event => {
              setFilter(event.target.value)
              setExpandedRows({})
            },
          },
            h('option', { value: 'all' }, t("全部按需（{p0}）", { p0: deferred.length })),
            h('option', { value: 'overridden' }, t("已覆盖（{p0}）", { p0: overriddenCount })),
            h('option', { value: 'factory' }, t("出厂默认（{p0}）", { p0: deferred.length - overriddenCount })),
            h('option', { value: 'dirty' }, t("未保存改动（{p0}）", { p0: dirtyItemCount })),
          ),
          h('button', {
            type: 'button',
            className: btnClass(),
            disabled: busy || drafting || routing || effectivePlan.enabled !== true,
            title: effectivePlan.enabled === true ? t("用 {p0} / {p1} 批量起草（含簇导语）", { p0: effectivePlan.provider, p1: effectivePlan.model }) : (effectivePlan.reason ?? t("起草不可用")),
            onClick: () => void draftAll(),
          }, drafting
            ? t("起草中（{p0}/{p1} 批）…", { p0: progress?.current ?? 1, p1: progress?.total ?? 1 })
            : effectivePlan.enabled === true ? t("批量 AI 起草（{p0}）", { p0: batchDraftCount }) : t("起草不可用")),
          h('button', {
            type: 'button',
            className: btnClass(),
            disabled: busy || drafting,
            onClick: () => {
              updateDrafts({})
              updateResets(Object.fromEntries(deferred.map(item => [item.name, true])))
              updateClusterDrafts({})
              updateClusterResets(Object.fromEntries(deferredClusterIds.map(id => [id, true])))
              setMessage({ tone: 'warn', text: t("已在草稿中恢复出厂摘要并清空簇导语，点击「保存目录」后落盘。") })
            },
          }, t("恢复出厂")),
        ),
        h('div', { className: 'dsh-tg-config-strip' },
          h('div', { className: 'dsh-tg-config-row' },
            h('div', { className: 'dsh-tg-field-atom' },
              h('span', null, t("摘要挡位")),
              h('div', { className: 'dsh-tg-seg', role: 'group', 'aria-label': t("摘要挡位") },
                tierPlan.tiers.map(spec => h('button', {
                  key: spec.id,
                  type: 'button',
                  className: 'dsh-tg-seg-btn',
                  'aria-pressed': tierPlan.active === spec.id,
                  disabled: busy || drafting || routing,
                  title: t("{p0} 字以内 · {p1} 条/批 · maxTokens {p2}", { p0: spec.max, p1: spec.batch, p2: spec.maxTokens }),
                  onClick: () => void chooseTier(spec.id),
                }, spec.label))),
              h('span', { style: styles.dim }, t("{p0} 字以内 · {p1} 条/批", { p0: tierPlan.spec.max, p1: tierPlan.spec.batch })),
            ),
          ),
          h('div', { className: 'dsh-tg-config-row' },
            renderDraftModelSelect({
              plan: effectivePlan,
              routing,
              disabled: busy || drafting,
              ariaLabel: t("起草摘要使用的模型"),
              onChange: event => void chooseRoute(event),
            }),
            renderDraftLanguageSelect({
              plan: effectivePlan,
              routing,
              disabled: busy || drafting,
              onChange: event => void chooseLanguage(event),
            }),
            h('div', { className: 'dsh-tg-field-atom' },
              h('button', {
                type: 'button',
                className: 'dsh-tg-linkbtn',
                'aria-expanded': previewOpen,
                title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                'data-tg-tip': t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                'data-tg-tip-pos': 'below',
                onClick: () => setPreviewOpen(previous => !previous),
              }, previewOpen
                ? t("收起预览")
                : (typeof catalog?.text === 'string' && catalog.text.length > 0
                    ? t("目录预览（{p0} · {p1} 字）", { p0: typeof catalog?.tokens === 'number' ? catalog.tokens : estimateTokens(catalog.text), p1: catalog?.chars ?? 0 })
                    : t("目录预览（{p0} 字）", { p0: catalog?.chars ?? 0 }))),
              visibleDeferredItems.length > 0
                ? h(React.Fragment, null,
                    h('span', { className: 'dsh-tg-vsep', 'aria-hidden': true }),
                    h('button', {
                      type: 'button',
                      className: 'dsh-tg-linkbtn',
                      onClick: toggleExpandAllSummaries,
                    }, anySummaryExpanded ? t("全部收起") : t("全部展开")),
                  )
                : null,
            ),
          ),
        ),
        effectivePlan.enabled !== true
          ? h('p', { style: styles.hint }, t("模型起草当前不可用：{p0}。手写摘要不受影响。", { p0: effectivePlan.reason ?? t('未知原因') }))
          : null,
        routeGroups.length === 0
          ? h('p', { style: styles.hint }, effectivePlan.enabled === true
            ? t("未发现可选的模型目录，当前沿用已配置的路线；模型选择不可用。")
            : t("未发现可选的模型目录。"))
          : null,
        message !== undefined ? h(MessageBar, { message, onClose: () => setMessage(undefined) }) : null,
        previewOpen
          ? h('div', { style: styles.card },
              h('div', { style: { ...styles.row, justifyContent: 'space-between' } },
                h('span', {
                  style: { fontWeight: 600, fontSize: '12px' },
                  title: t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                  'data-tg-tip': t("按英文 0.3 / 中文 0.6 token 每字符估算，仅供参考"),
                  'data-tg-tip-pos': 'below left',
                }, t("目录预览（新会话中模型收到的文本，{p0} · {p1} 字符）", { p0: typeof catalog?.tokens === 'number' ? catalog.tokens : estimateTokens(catalog?.text ?? ''), p1: catalog?.chars ?? 0 })),
                h('div', { className: 'dsh-tg-seg', role: 'group', 'aria-label': t("目录预览显示方式") },
                  h('button', {
                    type: 'button',
                    className: 'dsh-tg-seg-btn',
                    'aria-pressed': previewMode === 'raw',
                    onClick: () => setPreviewMode('raw'),
                  }, t("原文")),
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
          h('span', { className: 'dsh-tg-col-head' }, t("工具")),
          h('span', { className: 'dsh-tg-col-head', title: t("按需目录摘要（点击行展开编辑）") }, t("按需目录摘要（点击行展开编辑）")),
          h('span', { className: 'dsh-tg-num dsh-tg-col-head' }, t("字数 / 来源")),
          h('span', { className: 'dsh-tg-col-head', style: { justifySelf: 'end' } }, t("操作")),
        ),
        h('div', { className: 'dsh-tg-cluster-list' },
          visibleGroups.length === 0
            ? h('p', { style: styles.hint }, queryTerm.length > 0
                ? t("没有匹配当前搜索词的按需目录条目。")
                : t("当前筛选下没有按需目录条目。"))
            : visibleGroups.map(group => {
                // Same rule as the other two views: while searching every match
                // starts expanded and a click persists into the idle state.
                const searching = queryTerm.length > 0
                const isCollapsed = searching
                  ? (collapsedClustersInSearch[group.id] ?? false)
                  : collapsedClusters[group.id] === true
                const supportsHint = group.supportsHint === true
                const hintValue = supportsHint ? hintValueOf(group.id) : ''
                const hintFilled = supportsHint && hintValue.trim().length > 0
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
                      h('span', { style: styles.dim }, t("{p0} 项", { p0: group.items.length })),
                    ),
                    supportsHint
                      ? h('span', { style: styles.badge(hintFilled ? TOKEN.warn : TOKEN.muted) },
                          hintFilled ? t("已有导语") : t("无导语"))
                      : null,
                  ),
                  isCollapsed
                    ? null
                    : h(React.Fragment, null,
                        supportsHint
                          ? h('div', { className: 'dsh-tg-cluster-hint-inline' },
                              h('span', { style: styles.dim }, t("簇导语")),
                              h('input', {
                                type: 'text',
                                className: 'dsh-tg-input',
                                value: hintValue,
                                placeholder: group.defaultHint || t("填写适用场景，如：需要调用该 MCP 扩展能力时加载"),
                                'aria-label': t("{p0} 的簇级导语", { p0: group.name }),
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
                                t("{p0}/80 · {p1}", { p0: codePointLength(hintValue), p1: hintFilled ? t('已填') : t('未填') })),
                              h('button', {
                                type: 'button',
                                className: btnClass(),
                                style: { padding: '2px 7px', fontSize: '11px' },
                                'aria-label': t("重起草 {p0} 的簇级导语", { p0: group.name }),
                                disabled: busy || drafting || routing || effectivePlan.enabled !== true,
                                title: effectivePlan.enabled === true
                                  ? t("用 {p0} / {p1} 重起草该簇导语（不改动工具摘要）", { p0: effectivePlan.provider, p1: effectivePlan.model })
                                  : (effectivePlan.reason ?? t("起草不可用")),
                                onClick: () => void redraftClusterHint(group),
                              }, t("重起草")),
                              h('button', {
                                type: 'button',
                                className: btnClass(),
                                style: { padding: '2px 7px', fontSize: '11px' },
                                disabled: busy || drafting || !hintFilled,
                                onClick: () => {
                                  updateClusterDrafts(previous => {
                                    const next = { ...previous }
                                    delete next[group.id]
                                    return next
                                  })
                                  updateClusterResets(previous => ({ ...previous, [group.id]: true }))
                                },
                              }, t("清空")),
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
                              }, val.trim().length > 0 ? val : t("暂无摘要，点击展开编辑…")),
                              h('span', { className: 'dsh-tg-num' },
                                t("{p0}/120 · {p1}", { p0: codePointLength(val), p1: isMod ? t('已改') : t('出厂') })),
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
                                    ? t("用 {p0} / {p1} 重起草这一条", { p0: effectivePlan.provider, p1: effectivePlan.model })
                                    : (effectivePlan.reason ?? t("起草不可用")),
                                  onClick: () => {
                                    setExpandedRows(previous => ({ ...previous, [item.name]: true }))
                                    void redraftOne(item.name)
                                  },
                                }, t("重起草")),
                                h('button', {
                                  type: 'button',
                                  className: btnClass(),
                                  style: { padding: '2px 7px', fontSize: '11px' },
                                  'aria-label': t("{p0} {p1} 的按需目录摘要", { p0: expanded ? t('收起') : t('编辑'), p1: item.name }),
                                  'aria-expanded': expanded,
                                  onClick: () => setExpandedRows(previous => ({ ...previous, [item.name]: !expanded })),
                                }, expanded ? t("收起") : t("编辑")),
                              ),
                            ),
                            expanded
                              ? h('div', { className: 'dsh-tg-inline-editor' },
                                  h('textarea', {
                                    className: 'dsh-tg-textarea',
                                    rows: 2,
                                    value: val,
                                    'aria-label': t("{p0} 的按需目录摘要", { p0: item.name }),
                                    onChange: event => updateDrafts(previous => ({
                                      ...previous,
                                      // `maxLength` counts UTF-16 units; the documented cap is code points.
                                      [item.name]: truncateCodePoints(event.target.value, 120),
                                    })),
                                  }),
                                  h('div', { style: styles.spread },
                                    h('span', { style: styles.dim }, t("出厂摘要：{p0}", { p0: factoryText(item.name) || t('（无）') })),
                                    h('span', { className: 'dsh-tg-num' }, t("{p0} / 120 字符", { p0: codePointLength(val) })),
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
        // Locale is optional and provided asynchronously by `dsh-client-locale`
        // (which waits for `slots`, `remote`, and `configForms`). Using an
        // optional child scope via `ctx.inject(['locale'], ...)` attaches as
        // soon as the host provides `locale`, while keeping the panel mountable
        // (in Chinese) on host builds that do not ship the locale service.
        const attachLocale = (scope, locale) => {
          if (locale == null
            || typeof locale.register !== 'function'
            || typeof locale.bind !== 'function'
            || activeLocaleService === locale) {
            return
          }
          activeLocaleService = locale
          const effectHost = typeof scope?.effect === 'function' ? scope : ctx
          try {
            effectHost.effect(() => locale.register(LOCALE_NS, { zh: DICTIONARY_ZH, en: DICTIONARY_EN }), 'tool-governance: dictionaries')
          } catch (error) {
            // The host rejects a namespace/locale it already holds. That only
            // happens for this plugin's own namespace (a remount raced the
            // disposal), where the dictionary is byte-identical — so binding to
            // it is all that is left to do. Letting this throw would take the
            // whole section down instead of degrading to Chinese.
            if (typeof console !== 'undefined' && typeof console.warn === 'function') {
              console.warn('[tool-governance] locale registration skipped:', error?.message ?? error)
            }
          }
          t = locale.bind(LOCALE_NS)
          // Unconditionally clean up module-level bindings on scope disposal
          // even when the host locale service omits `subscribe`, so a remount
          // with the same service instance re-registers cleanly.
          effectHost.effect(() => {
            const unsubscribe = typeof locale.subscribe === 'function'
              ? locale.subscribe(() => notifyLocaleChange())
              : undefined
            return () => {
              if (typeof unsubscribe === 'function') unsubscribe()
              if (activeLocaleService === locale) {
                activeLocaleService = undefined
                t = fallbackT
                notifyLocaleChange()
              }
            }
          }, 'tool-governance: locale subscription')
          notifyLocaleChange()
        }
        if (typeof ctx.inject === 'function') {
          ctx.inject(['locale'], child => {
            const svc = child?.locale ?? (typeof child?.get === 'function' ? child.get('locale') : undefined)
            attachLocale(child, svc)
          })
        }
        if (activeLocaleService === undefined && typeof ctx.get === 'function') {
          attachLocale(ctx, ctx.get('locale'))
        }
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register({
            name: 'settings.section',
            id: SECTION_ID,
            order: 60,
            label: () => t("工具治理"),
          }, Panel),
        )
      },
      // Pure editor logic, exposed for the vm-based client tests.
      __test: {
        summarySavePlan,
        summaryDirty,
        floatingTipPosition,
        installFloatingTips,
        clusterHintSavePlan,
        clusterHintDirty,
        codePointLength,
        truncateCodePoints,
        toolListSummary,
        toolSourceLabel,
        toolDescriptionTip,
        draftRouteLabel,
        summaryTierPlan,
        SummaryStudio,
        DICTIONARY_EN,
        DICTIONARY_ZH,
        LOCALE_NS,
        presetStats,
        presetOnlyBlocked,
        presetOnlyProjection,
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
        filterLabels,
        slimFilterLabels,
        stateLabels,
        fallbackTiers,
        formatChars,
        estimateTokens,
        draftLanguageLabels,
        renderDraftLanguageSelect,
        subagentScopes,
        subagentHints,
        modeHints,
        presetLabel,
        tablistKeyHandler,
        TOP_TAB_IDS,
        SUB_TAB_IDS,
        MessageBar,
        modeLabels,
        topModeLabels,
        strategyLabels,
        presetCanIsolate,
        defaultGovStrategy,
        formatSavedAt,
      },
    }
  },
})
