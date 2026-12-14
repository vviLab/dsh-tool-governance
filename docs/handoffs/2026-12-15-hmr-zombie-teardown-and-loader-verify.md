# Handoff · 2026-12-15 · 热重载多 Agent 僵尸重挂载与 tg_load_tools 解锁可见性修复

> 当前状态：基于 `v2.5.3`（基线 commit `dc00751`，工作树保留上一轮未提交的估算 tokens / 提示 / 使用率修复；本轮未提交、未升版、未发版）完成 DSH 会话 `session-4b4313d5-8332-4012-8506-c5fd797a3e6c` 根因核实，并落地多 Agent 热重载防僵尸卸载、`tg_load_tools` 解锁后真实可见性校验、旧版 PTC 折叠态判定统一及 `tools.names()` 优先存活判定；两轮独立只读 Review 闭环（首轮 4 中 1 低全修，复审 0 高 / 0 中 / 0 低）。

## 1. 本轮实际完成

- **根因核实与原会话判断甄别**：交叉核对 `session-4b4313d5-8332-4012-8506-c5fd797a3e6c`、关联历史会话（`session-d11f31b5`、`session-4580fd48` 与误归因的 `session-73fc317e`）及 DSH 上游 `dsh-tools` / `dsh-hmr` / `cordis` 源码，证伪「`ensureWarm()` 缓存收窄是直接主因」的推测；确认直接根因为插件热重载卸载 ≥2 个受治理 Agent（例如主会话与 `subagents: "all"` 子代理）时，Cordis 按 LIFO 逆序销毁导致 `detachAgent` 同步触发仍活跃的 `ctx.on('tools/change', onToolsChange)` 将已卸载 Agent 异步重挂载成僵尸实例，新旧两套掩码/加载器互锁引发 `tg_load_tools` 报告 `loaded` 后调用报 `UNKNOWN_TOOL`。同时驳回原会话将 `ensureWarm()` 的 `authoritativeScope` 改为单调并集的建议，避免回退 2026-12-09 热卸载插件缓存清理能力。
- **热重载防僵尸卸载与初始化并发守卫（`src/index.js`）**：
  - 重排 `ctx.effect` 注册顺序：先注册 Agent 清理循环（`while (agentStates.size > 0)`），再注册全部 `ctx.on(...)` 监听器，最后注册 `pluginDisposed = true` 哨兵使其在 Cordis LIFO 销毁时最先执行，切断销毁期间 `onToolsChange` 异步重挂载链路。
  - 新增幂等 `disposeAgentState()`（先快照并清空全部 `dispose*` 与 `shadowDisposers` 再逐一调用）、`attachingAgents` 并发附着防重入集合与 `state.initializing` 标志（避免 `await ensureWarm()` / `await restoreLoaded()` 期间并发事件对半初始化 Agent 施加错误掩码）。
  - 在全部入口、异步 `await` 续行、定时回调以及 `restrict()` / `register()` / `prompt.section()` 同步返回后补齐 `pluginDisposed || state.disposed` 复核。
- **`tg_load_tools` 解锁后真实可见性校验与 `alreadyLoaded` 诚实拒绝（`src/core/loader-tool.js`、`src/core/policy.js`、`src/index.js`）**：
  - `createLoaderTool()` 新增可选 `verifyVisible` 回调；`applyAgent()` 后经 `readLiveVisible()` 校验目标是否真正进入 Agent 可见视图。被外部 `restrict()` 隐藏或上游撤回的目标会从 `state.loaded` 回滚并二次 `applyAgent()` 升级记入 `state.upstreamHidden`，跳过状态落盘与 `guidance` 投递，以 `ok: false` / `reason: 'failed'` 拒绝，同时保留同批可见目标的部分成功。
  - `expandLoadRequest()` 新增可选 `unavailable` 集合；此前解锁但后续不再暴露的工具拒绝返回 `reason: 'failed'`，不再谎报 `alreadyLoaded`。
  - 统一无 `tools.visible()` 旧版 PTC 宿主的 `RESERVED_TOOL`（`run_code`）折叠视图检测（覆盖 `isPtcRoot()`、`detectAgentView()`、`seedWarmFromAgent()`、`ensureWarm()`、`applyAgentOnce()`、`readLiveVisible()`），防止 `ownLayer` 让旧版 PTC 误判为全量原生视图；旧版 PTC 宿主自动跳过 `verifyVisible`。
- **`scopeKnown` 优先存活判定与防污染（`src/index.js`）**：宿主提供 `tools.names(agent)` 时，`applyAgentOnce()` 优先用 `scopeKnown`（`known`）判定延迟工具存活，并在 Pass 2 跳过 `!known2.has(item)` 项，使已卸载插件的工具归入 `stale` 而不污染 `state.upstreamHidden`（避免面板误标「自管」）。
- **回归测试与两轮独立只读 Review（`tests/plugin.test.mjs`、`tests/policy.test.mjs`）**：`makeHost` 新增 `stackedRestricts`、`disposePlugin()`、`listenerCount()` 能力；新增 9 条回归测试（总计 373 → 382 条），覆盖多 Agent LIFO 卸载、异步卸载竞态、同步 `restrict()` 期间卸载、`state.initializing` 并发保护、外部 `restrict()` 下部分成功与 `alreadyLoaded` 诚实拒绝、`scopeKnown` 卸载判定及无 `tools.visible()` 旧版 PTC 回归。两轮独立只读 Review 闭环（首轮 4 中 1 低全数核实修复，次轮 0 高 / 0 中 / 0 低）。
- **文档同步**：更新 `AGENTS.md`（进展条目 ⑧、长期禁区、测试数 382、唯一最新交接指针）、`docs/spec.md`（§2.3、`§3`、缺陷修复登记与 `§4` 排障）、`docs/design.md`（口径、§2、§4.2、§7 排障与修订记录）、`CONTRIBUTING.md`（测试数 382），并在上一份交接顶部追加接棒横幅。
- 关键改动范围（本轮直接修改）：`src/index.js`、`src/core/loader-tool.js`、`src/core/policy.js`、`tests/plugin.test.mjs`、`tests/policy.test.mjs`、`AGENTS.md`、`CONTRIBUTING.md`、`docs/spec.md`、`docs/design.md`、`docs/handoffs/2026-12-15-tooltip-clipping-and-usage-rate.md`、`docs/handoffs/2026-12-15-hmr-zombie-teardown-and-loader-verify.md`。工作树同时保留上一轮未提交的估算 tokens / 提示 / 使用率修复文件（`src/client.js`、`src/core/scan.js`、`src/core/sessions.js`、`README.md` 等，详见上一份交接）。
- 基线 commit：`dc00751`（本地 `main`，与上一轮未提交改动共用工作树；本轮未提交、未推送、未发版）。

## 2. 已确认决定与文档指针

- **不回退缓存清理语义**：不采纳将 `ensureWarm()` 的 `authoritativeScope` 改为单调并集的方案，改由 `tools.names(agent).known` 优先判定存活并防 `upstreamHidden` 污染 → 见 `docs/design.md`、`docs/spec.md`。
- **旧版 PTC 折叠视图边界**：无 `tools.visible()` 的旧版 PTC 宿主按是否包含保留工具 `run_code` 判定折叠视图并跳过 `verifyVisible`，防止把正常 PTC 解锁误判隐藏；提供 `tools.visible()` 的新 PTC 宿主执行完整校验 → 见 `docs/design.md`、`docs/spec.md`。
- **Cordis LIFO 卸载秩序入禁区**：禁止将 Agent 清理 `ctx.effect` 注册在 `ctx.on('tools/change', ...)` 之后，亦禁止在异步续行或定时回调遗漏 `pluginDisposed` 守卫 → 见 `AGENTS.md`。
- **上轮未提交改动与未决 UI/口径决策**：估算 tokens 口径核实、fixed 浮层与使用率并集口径延续追踪 → 见 `docs/handoffs/2026-12-15-tooltip-clipping-and-usage-rate.md`。

## 3. 实测验证结果

- `npm test`：**382/382 通过**（`fail 0`，退出码 0），其中含本轮新增的 9 条热重载卸载、`state.initializing`、外部 `restrict()` 校验、`scopeKnown` 与旧版 PTC 回归测试。
- `npm run check:counts`：`tests=382 dict=580+25=605 mismatches=0`（退出码 0）。
- `python3 .tools/check-naming.py --type auto .../docs/handoffs/2026-12-15-hmr-zombie-teardown-and-loader-verify.md`：`RESULT: PASS`（退出码 0）。
- `python3 .tools/check-agent-text.py`：`RESULT: PASS`（退出码 0）。
- `git diff --check`：无空白/冲突问题（退出码 0）。
- `wc -l AGENTS.md`：**92 行**（≤ 100 行上限，仅保留唯一最新交接指针）。
- 独立只读 Review（`research` 子代理两轮）：首轮检出 4 中 1 低并全部修复；次轮复核 0 高 / 0 中 / 0 低通过。

## 4. 未验证项、已知限制与卡点

- **尚未在真实运行中的 `dsh web` 实例做端到端热重载实测**：本轮验证全部基于 Node.js 内存宿主测试（模拟 Cordis LIFO `disposePlugin()`、`stackedRestricts`、`strictOwnLayerCollisions` 与 `exposeToolsLookup`），未在真实 `dsh-hmr` 进程内触发文件变更热重载。
- **现网生效前置条件**：若当前已有旧版 `dsh web` 进程在运行，其内存中仍是修复前的卸载逻辑，必须先重启一次 `dsh web` 载入新代码后，后续热重载才会受 `pluginDisposed` 与 LIFO 顺序保护。
- **外部 `restrict()` 不可越权解除**：当其他插件对同一工具施加独立 `restrict({ deny })` 时，本插件只能校验后回滚并诚实返回 `reason: 'failed'`，无法越过宿主作用域解除外部拒绝。
- **同工作树遗留项**：上一轮未提交的估算 tokens / 悬浮提示 / 使用率修改的未验证项与低风险说明延续见 `docs/handoffs/2026-12-15-tooltip-clipping-and-usage-rate.md` 第 4 节。
- **未授权发布操作**：本轮无提交、推送或发版授权，工作区保持未提交状态。

## 5. 待确认问题

- 是否需要重启 `dsh web` 并在含受治理子代理的真实会话中做一次热重载与 `tg_load_tools` 解锁冒烟验证？
- 是否准备将工作树累计未提交改动（估算 tokens 统一、悬浮提示与使用率修复、本次热重载防僵尸与解锁可见性修复）整理提交，并按 `CONTRIBUTING.md` 流程升版发布（如 `v2.5.4`）？
- 上一轮交接遗留的 UI / 估算 tokens 确认项（设置页 tooltip 是否补充 DeepSeek 平均换算说明、浮层宽度是否按 `documentElement.clientWidth` 计算）见 `docs/handoffs/2026-12-15-tooltip-clipping-and-usage-rate.md` 第 5 节。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、`docs/spec.md`、`docs/design.md`、本文件（若同时涉及上一轮 UI / 统计改动，再沿链读 `docs/handoffs/2026-12-15-tooltip-clipping-and-usage-rate.md`）。
2. 第一步动作：若执行真机复验，先重启 `dsh web` 载入新版插件，再在主会话 + 受治理子代理并存场景触发一次热重载并调用 `tg_load_tools` 验证解锁可调用；若获用户授权提交/发版，先复跑 `npm test`、`npm run check:counts` 与 `python3 .tools/check-agent-text.py`，确认工作树变更后按 `CONTRIBUTING.md` 执行发布流程。
