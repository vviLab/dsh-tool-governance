# Handoff · 2026-12-07 · 同类加载器冲突提示按预设隔离与 UI 术语统一

> 当前状态：基于 `origin/main`（基线 commit `cdda428`，`v2.2.0` 已推送）完成两项 UI 问题修复、299/299 自动化回归测试与独立只读 Review 闭环；**已本地提交 `fix:`（未升版、未推送）**，待本机 DSH 目检后决定是否升版 `v2.2.1`。上一轮交接见 `docs/handoffs/2026-12-07-ptc-governance-fix.md`。

## 1. 本轮实际完成

- **修复同类加载器冲突提示跨预设误报（`src/index.js`）**：
  - 根因：`snapshot()` 原先将 `candidate`（`liveGlobal ∪ cached.presetNames ∪ configured`）直接传给 `conflictsOf()`。当 `tool_activate`（如梁神模式提供）注册在全局注册表、但被预设作用域或上游门控对「标准模式」隐藏时，「标准模式」配置视图也会弹出冲突提示；残留配置或已失效预设（`stalePreset`）同样会误报。
  - 修复：在 `snapshot()` 中遍历活跃 Agent 时同步收集当前预设活跃视图 `activeVisible`，新增 `visibleToolsForConflicts(cached, liveGlobal, activeVisible, upstream)`——当 `cached.reliable && cached.scopeComplete` 时以 `cached.scopeNames ∪ cached.own` 为底集、剔除 `upstream` 后并入 `activeVisible`；并在 `stalePreset === true` 时跳过 `conflictsOf()`。
- **统一面向用户的中文 UI 与告警文案术语（`src/index.js`、`src/client.js`）**：
  - 将面向用户的中文提示中混用的 `Preset`、`passthrough`、`preset-only` 统一为面板既定中文术语 `预设`、`直通`、`仅自带工具`：
    - `src/index.js`（6 处）：`conflictsOf()` 提示改为「检测到同类加载器 `${legacy}`，建议该预设保持直通以免双重披露互相覆盖」，同步统一运行期与快照告警中的 5 处 `Preset` / `preset-only` 文案。
    - `src/client.js`（9 处）：统一放弃改动提示、统计空态、无可用/失效预设告警与清理按钮、PTC 降级告警、直通模式说明、AI 起草与按需目录空态中的 `Preset` → `预设`。
- **回归测试与独立只读 Review 闭环（`tests/plugin.test.mjs`、`tests/client.test.mjs`）**：
  - 在 `tests/plugin.test.mjs` 新增 2 条回归用例，覆盖：全局注册 `tool_activate` 但被 `standard` 作用域屏蔽（含残留配置）时不误报而可见预设正常告警；0 活跃 Agent 时仅凭 `cached.scopeNames` 命中告警且 `stalePreset` 不误报；同步更新 `tests/client.test.mjs` 与 `tests/plugin.test.mjs` 中 2 处旧文案断言。
  - 独立零历史只读 Subagent 按 `05-review-and-walkthrough.md`（模板 5B）审阅，结论为 **0 高 / 0 中 / 3 低**；已采纳其中 2 项低严重度建议（`stalePreset` 跳过冲突检查 + 补齐 0 活跃 Agent 作用域命中测试）并复测通过。
- **文档同步**：更新 `AGENTS.md` 最新进展与最新交接指针，沉淀本交接文档。

## 2. 已确认决定

- 面向用户的中文界面与告警文案统一使用 `预设`、`直通`、`仅自带工具`（内部配置字段、代码标识符与 API 英文错误响应保持不变，避免破坏协议与既有单测）。
- 同类加载器冲突检测仅针对当前预设实际可见的工具集合（含活跃 Agent 可见工具），不因其他预设全局注册或历史残留配置误报，失效预设不触发冲突告警。

## 3. 实测验证结果

- **全量自动化测试**：`npm --prefix 10-Projects/70-dsh-tool-governance test`（`node --test 'tests/*.test.mjs'`）**299/299 通过**（0 失败、0 跳过）。
- **术语残留检索**：正则扫描 `src/client.js` 与 `src/index.js` 中含中文字符的行，确认面向用户的中文文案已无 `Preset`、`passthrough`、`preset-only` 混用残留。
- **独立只读 Review**：零历史 `research` Subagent 实测 `npm test` 并完成全量改动审阅，无高/中严重度问题。

## 4. 未验证项、已知限制与待确认事项

- **未验证项（需本机 DSH 实机目检）**：尚未在真实 DSH Web 设置页重启/刷新后目检——需确认在同时启用梁神模式与标准模式的真实环境中，「标准模式」顶部不再弹出 `tool_activate` 提示，切换到「梁神模式」时正常弹出且文案为「建议该预设保持直通以免双重披露互相覆盖」。
- **已知限制**：在不支持 `tools.visible()` 的老版本 DSH 宿主上，若某预设为 PTC 根导致 `cached.reliable === false`，`visibleToolsForConflicts()` 会保守回退到 `liveGlobal`；具备 `tools.visible()` 的现代宿主不受影响。
- **待人工确认**：
  1. 本次改动已本地提交；本机目检通过后，是否升版发布 `v2.2.1`（若升版需按 `CONTRIBUTING.md` 同步 `package.json`、`CHANGELOG.md`、`README.md`、`docs/install-and-rollback.md` 与 `AGENTS.md` 中的版本号）。

## 5. 下一轮会话起步建议

1. 先读 `AGENTS.md` 与本文件（`docs/handoffs/2026-12-07-ui-conflict-scope-and-terms-fix.md`）。
2. 运行 `git status` 与 `npm test` 确认本地工作区状态（本次修复已提交），结合本机 DSH 设置页实机目检结果，按 `CONTRIBUTING.md` 决定是否走 `v2.2.1` 升版发布流程。
