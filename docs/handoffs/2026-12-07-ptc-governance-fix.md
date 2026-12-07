# Handoff · 2026-12-07 · PTC 模式下治理静默失效修复与端到端实测闭环

> 当前状态：已完成 P0（底层注册表查询接入）+ P1（PTC 提示语补充）+ P2（单测 + 真实 DSH PTC 端到端实测 + 独立只读 Review 闭环）、`README.md` 面向人类扫读的整体重构，并已将版本升至 **`v2.2.0`** 且同步全部安装文档；**本地已提交，待推送 `main` 触发自动 Release**。上一轮交接见 `docs/handoffs/2026-12-07-ptc-governance-investigation.md`。

## 1. 本轮实际完成

- **P0 · 底层注册表探查修复（`src/index.js`）**：
  - 新增 `definitionsIn(tools, scope)` 优先调用宿主 `tools.visible(scope)`（遇非直接定义候选时回退 `tools.registered(name, scope)`），旧宿主无此方法时回退 `tools.getAll(scope)`；`definitionOf(tools, scope, name)` 优先调用 `tools.registered(name, scope)`，旧宿主回退 `tools.get(name, scope)`。
  - 新增 `isPtcRoot(tools, scope)` 与 `detectAgentView(tools, agent)`（均带 `typeof tools?.getAll === 'function'` 能力探测），将 `tools.getAll()` 收敛为仅用于探测 PTC 根形态（`[run_code]`）。
  - 在 `warm` 缓存中拆分 `cached.isPtc`（是否为 PTC 根）与 `cached.reliable`（底层工具视图是否可枚举）：新 PTC 宿主下 `governance` 四态（`resident`/`slim`/`deferred`/`disabled`）、`ownLayer` 豁免、`upstreamHidden` 识别与 `guidance` 捕获全部生效；同时继续在面板、向导与运行期维持 PTC 下禁用 `preset-only`（`cached.isPtc || !cached.reliable`）。
  - `applyAgentOnce()` 的 `alive()` 补充读取 `tools.names(state.agent)?.known`（带 `.has` 类型收窄）。
- **P1 · PTC 专属提示语（`src/core/loader-tool.js`、`src/core/policy.js`、`src/index.js`）**：
  - `createLoaderTool({ ..., ptc })` 与 `catalogText({ ..., ptc })` 仅在 PTC 场景下补充「在 `run_code` 内解锁后，新绑定将在下一轮 `run_code` 生效（当前步不可直接调用）」与「建议一次批量解锁以减少 SDK 声明重复追加」提示；native 场景保持原文案逐字不变。
- **P2 · 测试与独立 Review 闭环（`tests/plugin.test.mjs`、`tests/policy.test.mjs`、`src/index.js`）**：
  - 在 `tests/plugin.test.mjs` 的 `makeHost()` 中增加 `realPtcRoot` 与 `declaredBindings(agent, step)`（模拟真实 `PtcToolRegistry` 的 `[run_code]` 根视图 + 底层 `visible`/`registered`/`names` + `stepBindings` 步级锁死语义），先复现失败再验证通过。
  - 独立零历史只读 Subagent Review 产出报告（0 高 / 1 中 / 3 低），已全部闭环修复：
    - 【中】`onPresetSelected()` 切换 Preset 时刷新 `state.view` 与 `seedWarmFromAgent()`，`syncAgentLoader()` 跟踪 `state.loaderPtc` 在 native ↔ PTC 切换或 `isPtc` 变化时重建 loader；
    - 【低】`restoreLoaded()` 改用带能力探测的 `detectAgentView()`、`tools.names().known` 增加 `typeof known?.has === 'function'` 收窄，并补齐 native ↔ PTC 切换及 `realPtcRoot` 下 `ownLayer` / `upstreamHidden` / `PUT /slim-descriptions` 回归单测。
- **文档同步**：更新 `docs/design.md`、`AGENTS.md` 与本交接文档。

## 2. 已确认决定

- 本次修复按 P0 + P1 + P2 全量推进；
- PTC 下继续维持禁用 `preset-only`；
- 先完成本地实现、实测、独立 Review 与本地提交，暂不升版/打 tag/推送发布。

## 3. 实测验证结果

- **自动化测试**：`npm test` **293/293** 全通过（含新增 5 条回归用例：`tests/plugin.test.mjs` 4 条 + `tests/policy.test.mjs` 1 条）。
- **真实 DSH PTC 端到端实测**：复用隔离环境 `/Users/ritian/Desktop/Work/.tmp/ptc-verify/`（`ptc-headless` 软链指向当前源码 + `overlay.yml` 启用 `tool-registry-ptc` + 本地确定性 `stub-llm.mjs`），运行 `dsh ptc-headless --patch overlay.yml "run ptc verification"`（退出码 0），核验全部 8 项不变量通过：
  1. 首轮 `tools:sdk` 不含 `web_fetch`（按需折叠生效）；
  2. 首轮 `tools:sdk` 不含 `workflow`（彻底屏蔽生效）；
  3. 首轮 `tools:sdk` 中 `read` 为精简文案（`slim` 生效）；
  4. 首轮 `tools:sdk` 中 `tg_load_tools` 含 PTC 下一轮 `run_code` 与批量解锁提示；
  5. `run_code` 内调用 `tools.tg_load_tools({ names: ["web_fetch"] })` 返回 `ok: true, loaded: ["web_fetch"]` 并带回 `tool:web_fetch` guidance 原文；
  6. `run_code` 内调用 `tools.workflow(...)` 报错 `tools.workflow is not a function`；
  7. 次轮追加 SDK 含 `web_fetch`、仍不含 `workflow` 且 `read` 仍为精简文案；
  8. 首轮与次轮 `msg[0]` 系统提示字节完全一致（Prompt Cache 前缀完好）。

## 4. 未尽事项与下一步

- **推送发布（待确认）**：`package.json`、`README.md`、`docs/install-and-rollback.md`、`AGENTS.md` 均已升至 `v2.2.0` 并通过 `npm test`（293/293），执行 `git push origin main` 即可由 `.github/workflows/release.yml` 自动创建 `v2.2.0` Release 与 `.tgz` 资产。
- **既有 v2.1.1 遗留目检**：重启本地 `dsh` 后在 Web 设置页目检 `browser_*` 显示为「按需」。
