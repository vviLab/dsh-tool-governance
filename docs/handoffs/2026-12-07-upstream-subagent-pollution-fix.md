# Handoff · 2026-12-07 · v2.1.1 修复子代理 `toolFilter` 污染 Preset「自管」判定（已发布）

> 当前状态：已完成问题根因定位、核心修复、5 条回归测试补齐、`docs/spec.md` 与 `docs/design.md` 同步、零历史只读 Subagent 独立 Review 闭环及 **`v2.1.1` 升版发布**（`npm test` **288/288 全绿**，`package.json` 已升至 `2.1.1`，已提交并推送 `main` 触发 `.github/workflows/release.yml` 自动发布）。上一轮交接见 `docs/handoffs/2026-12-07-v2.1.0-slim-resident-tools.md`。

## 1. 本轮实际完成

- **根因实查**：排查 `@linxin666/dsh-client-ui-browser-view`、`~/.dsh/profiles/web/tool-governance.json` 与宿主 `tools.restrict()` 调用链，确认 `browser_*`（11 项）均为全局无条件注册工具而非上游自管；问题由两处缺陷叠加触发：
  1. `standard` 开启 `subagents: "all"` 时，带 `toolFilter` 的子代理看不到 `browser_*`，配置为 `deferred` 保存后被写入该子代理的 `state.upstream`，而 `snapshot()` 对所有活动 Agent（主会话 + 子代理）的 `state.upstream` 取并集，污染了整个 Preset 的面板显示。
  2. `governanceSets()` 仅遍历 `pp.tools` 中的 `deferred`/`slim` 条目，导致 Agent 级上游门控工具在默认 `resident` 态下漏报、切为 `deferred` 后才突然跳变为「自管」。
- **核心修复（`src/index.js`）**：
  - 在 `applyAgentOnce` 中增加 `cached.reliable === true` 门控并独立维护 `state.upstreamHidden`，使 `priorUpstream` 读取 `state.upstreamHidden`，保持 `resident`/`deferred`/`slim`/`disabled` 判定一致且不误伤 PTC。
  - 新增 `presetUpstreamSet()`（`src/index.js#L2050-L2073`），统一用于 `snapshot()` 与 `validatePresetSlimGate()`：汇总「完整预设作用域差集」与「受治理**主会话 Agent** 的 `state.upstreamHidden` **交集**」，排除子代理。
  - `applySlimShadowsOnce()` 同步合并 `state.upstreamHidden`。
- **回归测试（`tests/plugin.test.mjs`）**：新增 5 条集成用例（`#L757-L917`），覆盖子代理 `toolFilter` 下保存 `deferred` / `slim`、多主 Agent 交集正反两分支，以及 Agent 级上游门控工具跨 `resident`/`disabled`/`slim` 门禁一致性。
- **文档更新**：同步更新 `docs/spec.md`、`docs/design.md`、`AGENTS.md` 与本交接文档。
- **关键改动范围**：`package.json`、`src/index.js`、`tests/plugin.test.mjs`、`README.md`、`CONTRIBUTING.md`、`AGENTS.md`、`docs/spec.md`、`docs/design.md`、`docs/install-and-rollback.md`、`docs/handoffs/2026-12-07-upstream-subagent-pollution-fix.md`。
- **基线 commit**：`8c9ee41`（`v2.1.0` 发布后最新提交）。

## 2. 已确认决定与文档指针

- Preset 级「自管」判定仅聚合完整预设作用域差集与受治理主会话 Agent 的 `upstreamHidden` 交集，子代理不参与聚合 → 见 `docs/spec.md`（§2.1、缺陷修复登记）与 `docs/design.md`（§2）。
- 独立只读 Review（零历史只读 Subagent，conversation `654ab4db-a6b6-4e40-96f4-30be3d70d6e1`）：无高严重度问题；其提出的 3 项中严重度测试缺口与文档行号锚点偏差已全部闭环修复。

## 3. 实测验证结果

- 执行命令：`npm --prefix 10-Projects/70-dsh-tool-governance test`
- 实际结果：退出码 `0`，**288/288 通过**（0 失败，耗时 ~2.6s；较基线 `8c9ee41` 的 283 条新增 5 条回归用例）。

## 4. 未验证项、已知限制与卡点

- **实机 Web UI 目检未执行**：`web` profile 通过 `link:` 挂载本仓库，需用户重启运行中的 `dsh` 实例并刷新设置页，实测确认 `standard` 下 `browser_*` 正常显示为「按需」而非「自管」。
- **既有模式切换时序边界**（Review 低严重度记录）：当 Preset 当前处于 `passthrough` / `preset-only` 时，若在同一次 `PUT /presets/:id` 中切入 `governance` 并同时对某 Agent 级上游门控工具启用 `slim`，保存期 `validatePresetSlimGate()` 尚无 `governedMain` 观测结果，仅靠预设作用域差集校验；但运行期 `applySlimShadowsOnce()` 仍会识别 `state.upstreamHidden` 并安全跳过 shadow 注册，不会误暴露隐藏工具。

## 5. 待确认问题

- 无。

## 6. 下一步（新会话从这里开始）

1. 先读：`AGENTS.md`、`docs/spec.md`、本文件。
2. 第一步动作：确认 GitHub Actions 自动 Release `v2.1.1` 发布成功，并在重启本地 `dsh` 实例后目检 Web 设置页中 `browser_*` 正常显示为「按需」。
