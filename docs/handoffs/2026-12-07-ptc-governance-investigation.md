# Handoff · 2026-12-07 · PTC 模式下治理静默失效实测定位与修复方案

> 当前状态：本轮仅完成真实 DSH 源码查证、本地 PTC 实测会话复盘与项目文档纠偏（**未修改业务代码与测试，未提交、未推送**）。基线代码仍为已发布的 **`v2.1.1`**（`13243b0`）。上一轮交接见 `docs/handoffs/2026-12-07-upstream-subagent-pollution-fix.md`。

## 1. 本轮实际完成

- **真实 DSH PTC 实测复盘**：复核本地真实 DSH 测试会话 `session-015f98c7-c705-4381-8af9-0f53f46479f1`（工作区 `.tmp/ptc-verify/` 隔离 DSH 启动链路 + 确定性本地模型桩），确认 `v2.1.1` 在真实 PTC 根下三态治理全部静默失效，而同一策略在 native 对照组下全部生效：
  - `read: slim`（精简）：未生效，`tools:sdk` 仍输出原始描述。
  - `web_fetch: deferred`（按需）：未生效，`web_fetch` 仍在 `tools:sdk` 中，目录未注入，`tg_load_tools` 回执 `{"ok":false,"rejected":[{"name":"web_fetch","reason":"unknown"}],"available":[]}`。
  - `workflow: disabled`（禁用）：未生效，`workflow` 仍在 `tools:sdk` 中且程序调用成功。
- **根因定位（插件侧探查路径缺陷）**：
  1. DSH 真实 `PtcToolRegistry.getAll()` 与 `get()` 恒只返回 `[run_code]`（`@deepseek-ai/dsh-tool-registry-ptc/lib/index.js#L1297-L1302`），`ToolsService.getAll(scope)` / `get(name, scope)` 经由根注册表转发（`@deepseek-ai/dsh-tools/lib/index.js#L660-L675`）。
  2. 插件所有枚举与定义读取入口（`globalNames()` `src/index.js#L245-L252`、`definitionOf()` `src/index.js#L117-L125`、`ensureWarm()` `src/index.js#L367-L382`、`applyAgentOnce()` `src/index.js#L1332-L1364`）均调用 `getAll()` / `get()`；当全局视图或预设作用域视图只剩 `run_code` 时，`governanceSets()` 将全部配置项判入 `stale`（`src/core/policy.js#L86-L89`），导致 `deny`/`deferred`/`disabled` 恒空，且 `applySlimShadowsOnce()` 因取不到原定义而直接跳过（`src/index.js#L1565-L1566`）。
  3. 既有 288 条测试未拦截的原因：`tests/plugin.test.mjs#L42` 中 PTC 用例（`kind: 'ptc'`）未传 `presetScoped: true`，假宿主的 `unscopedNames()` 仍返回全部业务工具，掩盖了真实 PTC 根下全局视图只剩 `run_code` 的场景。
- **DSH 源码一手核验与完整修复路径发现**：
  - 核验本机 `@deepseek-ai/dsh` 真实源码，确认 `ToolsService`（`ctx.tools`）原生提供绕过根注册表、直查底层注册表的公开方法：`tools.visible(scope)`（`dsh-tools/lib/index.js#L594-L608`）、`tools.names(scope)`（`#L615-L626`）与 `tools.registered(name, scope)`（`#L635-L649`）。借此不仅可修复按需与禁用，**`slim` 精简在 PTC 下也可直接拿到完整原始定义与原文哈希并生效**（无需放弃 `slim`）。
  - 同步确认 DSH PTC 两项真实运行时约束：
    1. `PtcToolRegistry.declaredBindings(toolStep)` 按当前模型步（`toolStep`）锁死绑定快照（`dsh-tool-registry-ptc/lib/index.js#L1381-L1393`），在同一次 `run_code` 内调用 `tg_load_tools` 解锁后，新绑定须到**下一轮 `run_code`** 才生效，当前 `src/core/loader-tool.js#L70` 描述未作提示。
    2. `dsh-system-prompt` 在 `tools:sdk` 变更时采用增量追加而非原地改写（`dsh-system-prompt/lib/index.js#L63-L122`），可保住前序 Prompt Cache 前缀，但每次解锁都会整段追加一份完整新版 `tools:sdk`，在 PTC 下应引导模型尽量批量解锁。
- **文档纠偏**：更新 `docs/design.md`（同步 PTC 现状、排障条目与 W8 修订记录）与 `AGENTS.md`（更新当前状态与最新交接指针）。
- **关键改动范围**：`docs/handoffs/2026-12-07-ptc-governance-investigation.md`、`docs/design.md`、`AGENTS.md`。
- **基线 commit**：`13243b0`（`v2.1.1` 发布提交，工作树无业务代码改动）。

## 2. 已确认决定与文档指针

- 本轮仅沉淀调查结论与文档纠偏，暂不修改业务源码、不提交、不推送。
- PTC 机制核验结论、排障更新与修订留痕 → 见 `docs/design.md`（§2、§6、附录修订记录）。
- 项目最新状态与新会话接棒路由 → 见 `AGENTS.md`。

## 3. 实测验证结果

- **DSH 宿主源码核验**：直接读取本机 `@deepseek-ai/dsh` 安装包内 `dsh-tools/lib/index.js`、`dsh-tool-registry-ptc/lib/index.js` 与 `dsh-system-prompt/lib/index.js`，逐行确认 `restrict({ deny })`、`setRoot()`、`visible()`、`names()`、`registered()`、`PtcToolRegistry.getAll()`、`declaredBindings(toolStep)` 及 `assembleSystemAdmission()` 行为。
- **本地实测会话复核**：运行 `node 10-Projects/70-dsh-tool-governance/scripts/measure-usage.mjs --session ~/.dsh/sessions/--Users-ritian-Desktop-Work--/session-015f98c7-c705-4381-8af9-0f53f46479f1/session.v4.jsonl.zstd --json` 与事件解码脚本，核实该会话内对 `.tmp/ptc-verify/` 真实 DSH PTC 与 native 对照实测结果及实验 A/B 结论。
- **仓库状态核对**：`git -C 10-Projects/70-dsh-tool-governance log -1 --oneline` 确认基线为 `13243b0`；本轮未修改 `src/` 或 `tests/`，未运行 `npm test`。

## 4. 未验证项、已知限制与卡点

- **v2.1.1 PTC 失效尚未修复**：当前发布版在全局 PTC 根或预设级注册工具的 PTC 场景下，四态治理仍会静默不生效。
- **底层 API 修复方案尚未实跑**：`tools.names(scope)` / `tools.registered(name, scope)` / `tools.visible(scope)` 在插件侧的接入与真实 DSH PTC 端到端回归尚未执行。
- **既有 v2.1.1 遗留项**：重启本地 `dsh` 后对 Web 设置页 `browser_*` 显示为「按需」的目检仍待完成。

## 5. 待确认问题

1. **修复方案拍板**：是否按以下三项启动修复（建议作为 `v2.1.2` 或 `v2.2.0`）：
   - **P0**：`definitionOf()` 与工具枚举链路优先接入 `tools.registered(name, scope)` / `tools.names(scope)` / `tools.visible(scope)`（旧宿主回退 `get()` / `getAll()`），`tools.getAll(agent)` 仅保留用于判定 `state.view === 'ptc'`，一次性修复 PTC 下的按需、禁用与 `slim` 精简。
   - **P1**：在 `tg_load_tools` 描述与 PTC 目录导语补充「`run_code` 内解锁后须在下一轮 `run_code` 调用新工具」与「建议一次批量解锁以减少 `tools:sdk` 整段追加」提示。
   - **P2**：在 `tests/plugin.test.mjs` 补齐 `kind: 'ptc' + presetScoped: true`（全局视图仅 `run_code`）及 `stepBindings` 锁死语义用例，并用真实 DSH PTC 桩跑通端到端回归。
2. **PTC 下 `preset-only` 边界**：接入 `tools.names()` / `tools.visible()` 后，技术上可枚举 PTC 预设自带工具；需确认是否同步放开 PTC 下的 `preset-only`，或继续维持禁用策略。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、`docs/design.md`、本文件。
2. 第一步动作：与用户确认第 5 节两项待确认问题后，先在 `tests/plugin.test.mjs` 编写 `kind: 'ptc' + presetScoped: true` 失败回归用例复现现状，再改造 `src/index.js` 探查链路与 `src/core/loader-tool.js` 提示语，并以真实 DSH PTC 桩完成端到端实测与独立只读 Review。
